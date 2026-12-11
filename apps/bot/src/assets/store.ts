import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";

/** Where uploaded/imported question images live. Local disk now; an S3/R2 implementation plugs in here. */
export interface AssetStore {
  readonly kind: "local" | "s3";
  put(key: string, bytes: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
}

const KEY_RE = /^[a-f0-9]{64}\.(png|jpg|webp)$/;

export class LocalAssetStore implements AssetStore {
  readonly kind = "local" as const;

  constructor(private readonly dir: string) {}

  private path(key: string): string {
    if (!KEY_RE.test(key)) throw new Error("invalid asset key");
    const full = normalize(join(this.dir, key));
    if (!full.startsWith(normalize(this.dir) + sep) && dirname(full) !== normalize(this.dir))
      throw new Error("invalid asset key");
    return full;
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.path(key), bytes);
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch {
      return null;
    }
  }
}

/** In-memory store for tests. */
export class MemoryAssetStore implements AssetStore {
  readonly kind = "local" as const;
  data = new Map<string, Buffer>();
  async put(key: string, bytes: Buffer): Promise<void> {
    this.data.set(key, bytes);
  }
  async get(key: string): Promise<Buffer | null> {
    return this.data.get(key) ?? null;
  }
}
