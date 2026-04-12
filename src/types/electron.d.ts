export interface ProjectSaveResult {
  ok: boolean;
  cancelled?: boolean;
  path?: string;
}

export interface ProjectLoadResult {
  ok: boolean;
  cancelled?: boolean;
  path?: string;
  data?: string;
}

declare global {
  interface Window {
    electronAPI?: {
      platform: string;
      saveProjectFile: (payload: string) => Promise<ProjectSaveResult>;
      loadProjectFile: () => Promise<ProjectLoadResult>;
    };
  }
}

export {};

