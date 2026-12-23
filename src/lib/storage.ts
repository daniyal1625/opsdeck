import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { BlobNotFoundError, del, get, put } from "@vercel/blob";
import { getServerEnv } from "./env";
import { resolveStoragePath } from "./security";

export async function saveAttachmentObject(storageKey: string, buffer: Buffer, mimeType: string): Promise<void> {
  const env = getServerEnv();
  if (env.storageDriver === "vercel-blob") {
    await put(storageKey, buffer, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: mimeType,
    });
    return;
  }
  await mkdir(env.storageDir, { recursive: true });
  const targetPath = resolveStoragePath(env.storageDir, storageKey);
  await writeFile(targetPath, buffer, { flag: "wx", mode: 0o600 });
}

export async function readAttachmentObject(storageKey: string): Promise<Buffer> {
  const env = getServerEnv();
  if (env.storageDriver === "vercel-blob") {
    const result = await get(storageKey, { access: "private", useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new Error("Attachment object not found");
    }
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }
  const filePath = resolveStoragePath(env.storageDir, storageKey);
  return readFile(filePath);
}

export async function deleteAttachmentObject(storageKey: string): Promise<void> {
  const env = getServerEnv();
  if (env.storageDriver === "vercel-blob") {
    try {
      await del(storageKey);
    } catch (error) {
      if (error instanceof BlobNotFoundError) return;
      throw error;
    }
    return;
  }
  try {
    await unlink(resolveStoragePath(env.storageDir, storageKey));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
