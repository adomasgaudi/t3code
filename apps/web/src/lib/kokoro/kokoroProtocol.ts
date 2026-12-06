export type KokoroWorkerRequest =
  | { readonly type: "speak"; readonly id: number; readonly text: string }
  | { readonly type: "cancel"; readonly id: number };

export type KokoroWorkerReply =
  | {
      readonly type: "chunk";
      readonly id: number;
      readonly samples: Float32Array<ArrayBuffer>;
      readonly sampleRate: number;
    }
  | { readonly type: "done"; readonly id: number }
  | { readonly type: "error"; readonly id: number; readonly message: string };
