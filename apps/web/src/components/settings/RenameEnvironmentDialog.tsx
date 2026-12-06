import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  ENVIRONMENT_NAME_MAX_LENGTH,
  type EnvironmentId,
  type ServerConfig,
} from "@t3tools/contracts";
import { useRef, useState } from "react";
import { T, useGT } from "gt-react";

import { environmentCatalog } from "~/connection/catalog";
import { useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Radio, RadioGroup } from "../ui/radio-group";
import { stackedThreadToast, toastManager } from "../ui/toast";

type RenameScope = "everywhere" | "device";

interface RenameEnvironmentTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** The name the server last reported; the label is a nickname while it differs. */
  readonly serverLabel: string | undefined;
  readonly serverConfig: Pick<ServerConfig, "environment"> | null;
  /** False for an environment this device does not save, which always shows the server's name. */
  readonly allowNickname: boolean;
}

// The popup unmounts when closed, so each open starts from the current label.
function RenameEnvironmentForm({
  target,
  onSaveStart,
}: {
  readonly target: RenameEnvironmentTarget;
  readonly onSaveStart: () => () => void;
}) {
  const gt = useGT();
  const { environmentId, serverLabel, serverConfig, allowNickname } = target;
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const everywhereBlocked =
    serverConfig === null
      ? gt`Connect to this environment to rename it on every device.`
      : serverConfig.environment.capabilities.environmentName !== true
        ? gt`Update T3 Code on this environment to rename it on every device.`
        : !canWriteSettings
          ? gt`Your session on this environment cannot change its settings.`
          : null;
  // All devices starts from the server's name, so an unchanged save never publishes a nickname.
  const initialLabel = (scope: RenameScope) =>
    scope === "everywhere" ? (serverLabel ?? target.label) : target.label;
  const [scope, setScope] = useState<RenameScope>(
    everywhereBlocked === null || !allowNickname ? "everywhere" : "device",
  );
  // Follows the live name until edited, so a rename from another device is not undone here.
  const [draft, setDraft] = useState<string | null>(null);
  const label = draft ?? initialLabel(scope);
  const [saving, setSaving] = useState(false);
  const setEnvironmentLabel = useAtomCommand(environmentCatalog.setLabel);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const hasNickname = serverLabel !== undefined && target.label !== serverLabel;
  const trimmed = label.trim();
  const canSave =
    !saving &&
    trimmed.length <= ENVIRONMENT_NAME_MAX_LENGTH &&
    trimmed !== initialLabel(scope) &&
    (scope === "everywhere" ? everywhereBlocked === null : trimmed !== "" || hasNickname);

  const failed = (description: string) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not rename environment`,
        description,
      }),
    );

  const saveNickname = async (nickname: string | null) => {
    const result = await setEnvironmentLabel({ environmentId, label: nickname });
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      failed(
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`The label was not saved.`,
      );
    }
    return false;
  };

  const save = async () => {
    if (!canSave) return;
    const onDone = onSaveStart();
    setSaving(true);
    let saved: boolean;
    if (scope === "everywhere") {
      // An empty name gives the environment its machine's name. A failure shows its own toast.
      saved = await new Promise<boolean>((resolve) =>
        updateSettings(
          { environmentName: trimmed },
          { onSaved: () => resolve(true), onFailed: () => resolve(false) },
        ),
      );
      // Drop this device's nickname so the new name shows here too.
      if (saved && allowNickname && hasNickname) saved = await saveNickname(null);
    } else {
      saved = await saveNickname(trimmed === "" ? null : trimmed);
    }
    setSaving(false);
    if (saved) onDone();
  };

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>Rename environment</T>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="environment-label">
              <T>Name</T>
            </Label>
            <Input
              id="environment-label"
              value={label}
              onChange={(event) =>
                setDraft(event.target.value === initialLabel(scope) ? null : event.target.value)
              }
              placeholder={
                scope === "everywhere"
                  ? gt`Machine name`
                  : (serverLabel ?? gt({ context: "noun, environment name field" })`Label`)
              }
              maxLength={ENVIRONMENT_NAME_MAX_LENGTH}
              disabled={saving}
              autoFocus
            />
          </div>
          {allowNickname ? (
            <RadioGroup
              value={scope}
              onValueChange={(value) => setScope(value as RenameScope)}
              aria-label={gt`Where the name applies`}
              disabled={saving}
            >
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Radio value="everywhere" disabled={everywhereBlocked !== null} />
                <T>All devices</T>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Radio value="device" />
                <T>This device only</T>
              </label>
            </RadioGroup>
          ) : null}
          {everywhereBlocked !== null ? (
            <p className="text-sm text-muted-foreground">{everywhereBlocked}</p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" disabled={!canSave}>
          {saving ? gt`Saving…` : gt`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameEnvironmentDialog({
  open,
  onOpenChange,
  target,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly target: RenameEnvironmentTarget;
}) {
  const openingRef = useRef(0);
  const handleOpenChange = (nextOpen: boolean) => {
    openingRef.current += 1;
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPopup className="max-w-md">
        <RenameEnvironmentForm
          target={target}
          onSaveStart={() => {
            const opening = openingRef.current;
            return () => {
              if (openingRef.current === opening) handleOpenChange(false);
            };
          }}
        />
      </DialogPopup>
    </Dialog>
  );
}
