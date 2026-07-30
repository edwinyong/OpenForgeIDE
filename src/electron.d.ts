export {};

declare global {
  interface Window {
    openforge?: {
      invoke<T>(method: string, params?: unknown): Promise<T>;
      chooseWorkspace(): Promise<string | null>;
      openExternal(url: string): Promise<void>;
      window: { minimize(): Promise<void>; maximize(): Promise<void>; close(): Promise<void> };
      on(event: string, listener: (payload: unknown) => void): () => void;
    };
  }
}
