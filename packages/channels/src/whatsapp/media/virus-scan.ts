export type VirusScanResult = {
  clean: boolean;
  engine: string;
};

export interface VirusScanProvider {
  scan(input: { bytes: Uint8Array; mimeType: string }): Promise<VirusScanResult>;
}

/** Placeholder scanner. Swap for a real engine before wide rollout. */
export function createStubVirusScan(): VirusScanProvider {
  return {
    async scan() {
      return { clean: true, engine: 'stub' };
    },
  };
}

export function createScriptedVirusScan(clean: boolean): VirusScanProvider {
  return {
    async scan() {
      return { clean, engine: 'scripted' };
    },
  };
}
