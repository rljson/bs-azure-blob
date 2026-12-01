// @license
// Copyright (c) 2026 Rljson
//
// Use of this source code is governed by terms that can be
// found in the LICENSE file in the root of this package.

import { DefaultAzureCredential } from "@azure/identity";
import { ContainerClient, RestError } from "@azure/storage-blob";
import {
  type BlobBlock,
  type BlobProperties,
  type Bs,
  ContentId,
  type DownloadBlobOptions,
  type ListBlobsOptions,
  type ListBlobsResult,
  readBlocks,
  streamBlocks,
  verifyBlob,
  writeBlocks,
} from "@rljson/bs";

/** What a blob's list file holds: its properties and its blocks. */
interface StoredBlob {
  blobId: string;
  size: number;
  createdAt: string;
  blocks: BlobBlock[];
}

/** Where and as whom to sign in with Microsoft Entra ID. */
export interface BsAzureBlobEntraOptions {
  /**
   * URL of the container, e.g.
   * `https://myaccount.blob.core.windows.net/mycontainer`
   */
  readonly containerUrl: string;

  /**
   * Client ID of a user-assigned managed identity or a workload identity.
   * Without it, the identity is taken from the environment, e.g.
   * `AZURE_CLIENT_ID`.
   */
  readonly clientId?: string;
}

/**
 * The connection string of the Azure Storage emulator Azurite on its
 * default port, with its well-known development account.
 */
export const azuriteConnectionString = "UseDevelopmentStorage=true";

/**
 * Content-addressed blob storage in an Azure Blob Storage container.
 *
 * Every blob is stored as blocks (see `@rljson/bs`): each block once, as an
 * Azure blob `blocks/<blockId>`, and each blob as a small JSON list of its
 * blocks, `blobs/<blobId>.json`. Two versions of a file that share most of
 * their bytes therefore share most of their blocks in the container.
 *
 * Blocks and lists are written only if they do not exist yet, so storing
 * the same content from several places at once is safe.
 *
 * Deleting a blob deletes its list only. Its blocks stay: other blobs may
 * contain them.
 */
export class BsAzureBlob implements Bs {
  /**
   * Creates a store in a container.
   * @param container - The container; it must exist.
   */
  constructor(readonly container: ContainerClient) {}

  /**
   * A store that signs in with Microsoft Entra ID instead of a key. The
   * token comes from the default Azure credential chain: a workload
   * identity, a managed identity, environment variables or a signed-in
   * Azure CLI.
   * @param options - The container and, optionally, the identity.
   * @returns The store.
   */
  static withEntra(options: BsAzureBlobEntraOptions): BsAzureBlob {
    const { containerUrl, clientId } = options;
    const credential = new DefaultAzureCredential(
      clientId
        ? {
            managedIdentityClientId: clientId,
            workloadIdentityClientId: clientId,
          }
        : {},
    );
    return new BsAzureBlob(new ContainerClient(containerUrl, credential));
  }

  /**
   * A store signed in with a connection string, e.g. for the emulator
   * Azurite.
   * @param connectionString - The connection string of the account.
   * @param containerName - The container.
   * @returns The store.
   */
  static fromConnectionString(
    connectionString: string,
    containerName: string,
  ): BsAzureBlob {
    return new BsAzureBlob(
      new ContainerClient(connectionString, containerName),
    );
  }

  /**
   * Example instance for test purposes: the container
   * `bs-azure-blob-example` in Azurite.
   * @returns The store.
   */
  static get example(): BsAzureBlob {
    return BsAzureBlob.fromConnectionString(
      azuriteConnectionString,
      "bs-azure-blob-example",
    );
  }

  /**
   * Creates the container unless it exists. In production the container is
   * usually created with the account, and the identity may only use it.
   */
  async createContainer(): Promise<void> {
    await this.container.createIfNotExists();
  }

  // ...........................................................................
  // Names

  /**
   * Fails for an id that is no plain id: one or more letters, digits, `-`
   * and `_`, the characters of every id the store makes.
   * @param kind - `block` or `blob`.
   * @param id - The id.
   */
  private static _checkId(kind: "block" | "blob", id: string): void {
    if (!BsAzureBlob._isPlainId(id)) {
      throw new Error(`Invalid ${kind} id: ${JSON.stringify(id)}`);
    }
  }

  /**
   * Whether an id is plain.
   * @param id - The id.
   * @returns True if it is.
   */
  private static _isPlainId(id: string): boolean {
    return /^[\w-]+$/.test(id);
  }

  /**
   * The client of a block.
   * @param blockId - The block.
   * @returns The client.
   */
  private _blockClient(blockId: string) {
    BsAzureBlob._checkId("block", blockId);
    return this.container.getBlockBlobClient(`blocks/${blockId}`);
  }

  /**
   * The client of a blob's list.
   * @param blobId - The blob.
   * @returns The client.
   */
  private _blobClient(blobId: string) {
    BsAzureBlob._checkId("blob", blobId);
    return this.container.getBlockBlobClient(`blobs/${blobId}.json`);
  }

  // ...........................................................................
  // Errors

  /**
   * Whether an error is an answer of the service with one of the error
   * codes, e.g. `BlobNotFound`.
   * @param err - The error.
   * @param codes - The error codes of the service.
   * @returns True if it is.
   */
  private static _is(err: unknown, ...codes: string[]): boolean {
    return (
      err instanceof RestError && codes.includes(BsAzureBlob.errorCode(err)!)
    );
  }

  /**
   * The error code of the service in an error, e.g. `ContainerNotFound`.
   * An answer without a body, e.g. to a HEAD request, carries it in the
   * header `x-ms-error-code` only.
   * @param err - The error.
   * @returns The code, if any.
   */
  static errorCode(err: RestError): string | undefined {
    const details = err.details as { errorCode?: string } | undefined;
    return details?.errorCode ?? err.code;
  }

  /**
   * Writes bytes unless something is stored under the name already.
   * @param client - Where to write.
   * @param bytes - What to write.
   * @param metadata - Metadata of the Azure blob.
   */
  private static async _writeOnce(
    client: ReturnType<ContainerClient["getBlockBlobClient"]>,
    bytes: Buffer,
    metadata?: Record<string, string>,
  ): Promise<void> {
    try {
      await client.uploadData(bytes, {
        conditions: { ifNoneMatch: "*" },
        metadata,
      });
    } catch (err) {
      // Stored already, or stored meanwhile by someone else.
      if (!BsAzureBlob._is(err, "BlobAlreadyExists", "ConditionNotMet")) {
        throw err;
      }
    }
  }

  // ...........................................................................
  // Blocks

  /**
   * Reads a block.
   * @param blockId - The block.
   * @returns Its bytes.
   */
  private readonly _readBlock = async (blockId: string): Promise<Buffer> => {
    try {
      return await this._blockClient(blockId).downloadToBuffer();
    } catch (err) {
      if (BsAzureBlob._is(err, "BlobNotFound")) {
        throw new Error(`Block not found: ${blockId}`, { cause: err });
      }
      throw err;
    }
  };

  async getBlock(blockId: string): Promise<Buffer> {
    return this._readBlock(blockId);
  }

  async blockExists(blockId: string): Promise<boolean> {
    if (!BsAzureBlob._isPlainId(blockId)) return false;
    return this._blockClient(blockId).exists();
  }

  /**
   * Stores one block unless it is stored already.
   * @param content - The block's bytes.
   * @returns The block.
   */
  async setBlock(content: Buffer): Promise<BlobBlock> {
    const blockId = ContentId.of(content);
    await BsAzureBlob._writeOnce(this._blockClient(blockId), content);
    return { blockId, size: content.length };
  }

  // ...........................................................................
  // Blobs

  /**
   * Reads a blob's list.
   * @param blobId - The blob.
   * @returns What the list holds.
   */
  private async _readBlob(blobId: string): Promise<StoredBlob> {
    let bytes: Buffer;
    try {
      bytes = await this._blobClient(blobId).downloadToBuffer();
    } catch (err) {
      if (
        BsAzureBlob._is(err, "BlobNotFound") ||
        !BsAzureBlob._isPlainId(blobId)
      ) {
        throw new Error(`Blob not found: ${blobId}`, { cause: err });
      }
      throw err;
    }
    return JSON.parse(bytes.toString("utf8")) as StoredBlob;
  }

  /**
   * The properties in a blob's list.
   * @param stored - What the list holds.
   * @returns The properties.
   */
  private static _properties(stored: StoredBlob): BlobProperties {
    return {
      blobId: stored.blobId,
      size: stored.size,
      createdAt: new Date(stored.createdAt),
    };
  }

  /**
   * Writes a blob's list unless the blob is stored already. Size and
   * creation time also go into the metadata of the Azure blob, so that
   * listing needs no download.
   * @param blobId - The blob.
   * @param size - Its size.
   * @param blocks - Its blocks, all stored.
   * @returns The blob's properties.
   */
  private async _storeBlob(
    blobId: string,
    size: number,
    blocks: BlobBlock[],
  ): Promise<BlobProperties> {
    const stored: StoredBlob = {
      blobId,
      size,
      createdAt: new Date().toISOString(),
      blocks,
    };
    await BsAzureBlob._writeOnce(
      this._blobClient(blobId),
      Buffer.from(JSON.stringify(stored)),
      { size: String(size), createdat: stored.createdAt },
    );
    return BsAzureBlob._properties(await this._readBlob(blobId));
  }

  /**
   * Stores a blob. A stream is cut into blocks as it arrives and never held
   * whole.
   * @param content - The content.
   * @returns The blob's properties.
   */
  async setBlob(
    content: Buffer | string | ReadableStream,
  ): Promise<BlobProperties> {
    const { blobId, size, blocks } = await writeBlocks(
      content,
      ({ blockId }, bytes) =>
        BsAzureBlob._writeOnce(this._blockClient(blockId), bytes),
    );
    return this._storeBlob(blobId, size, blocks);
  }

  /**
   * Stores a blob made of blocks stored already.
   * @param blobId - The blob.
   * @param blocks - Its blocks, in order.
   * @returns The blob's properties.
   */
  async setBlobBlocks(
    blobId: string,
    blocks: BlobBlock[],
  ): Promise<BlobProperties> {
    BsAzureBlob._checkId("blob", blobId);
    for (const { blockId } of blocks) BsAzureBlob._checkId("block", blockId);
    if (await this.blobExists(blobId)) {
      return this.getBlobProperties(blobId);
    }
    const size = await verifyBlob(blobId, blocks, this._readBlock);
    return this._storeBlob(blobId, size, blocks);
  }

  /**
   * Reads a blob, or a range of it. A range reads only the blocks it
   * touches.
   * @param blobId - The blob.
   * @param options - Download options.
   * @returns Its content and properties.
   */
  async getBlob(
    blobId: string,
    options?: DownloadBlobOptions,
  ): Promise<{ content: Buffer; properties: BlobProperties }> {
    const stored = await this._readBlob(blobId);
    const content = await readBlocks(
      stored.blocks,
      this._readBlock,
      options?.range,
    );
    return { content, properties: BsAzureBlob._properties(stored) };
  }

  /**
   * Streams a blob, one block at a time.
   * @param blobId - The blob.
   * @returns The stream.
   */
  async getBlobStream(blobId: string): Promise<ReadableStream> {
    const { blocks } = await this._readBlob(blobId);
    return streamBlocks(blobId, blocks, this._readBlock);
  }

  /**
   * Deletes a blob's list. Its blocks stay: other blobs may contain them.
   * @param blobId - The blob.
   */
  async deleteBlob(blobId: string): Promise<void> {
    try {
      await this._blobClient(blobId).delete();
    } catch (err) {
      if (
        BsAzureBlob._is(err, "BlobNotFound") ||
        !BsAzureBlob._isPlainId(blobId)
      ) {
        throw new Error(`Blob not found: ${blobId}`, { cause: err });
      }
      throw err;
    }
  }

  async blobExists(blobId: string): Promise<boolean> {
    if (!BsAzureBlob._isPlainId(blobId)) return false;
    return this._blobClient(blobId).exists();
  }

  async getBlobProperties(blobId: string): Promise<BlobProperties> {
    return BsAzureBlob._properties(await this._readBlob(blobId));
  }

  async getBlobBlocks(blobId: string): Promise<BlobBlock[]> {
    return (await this._readBlob(blobId)).blocks;
  }

  /**
   * Lists the blobs, ordered by id as the other stores of `@rljson/bs`
   * order them (`localeCompare`). Reads the names and metadata of all
   * matching blob lists, no content. The continuation token is the id of
   * the last blob of the page before.
   * @param options - Prefix, page size and continuation token.
   * @returns One page of blobs.
   */
  async listBlobs(options?: ListBlobsOptions): Promise<ListBlobsResult> {
    const all: BlobProperties[] = [];
    for await (const { name, metadata } of this.container.listBlobsFlat({
      prefix: `blobs/${options?.prefix ?? ""}`,
      includeMetadata: true,
    })) {
      all.push({
        blobId: name.slice("blobs/".length, -".json".length),
        size: Number(metadata!["size"]),
        createdAt: new Date(metadata!["createdat"]),
      });
    }
    all.sort((a, b) => a.blobId.localeCompare(b.blobId));

    const token = options?.continuationToken;
    const start = token
      ? all.findIndex((b) => b.blobId.localeCompare(token) > 0)
      : 0;
    const from = start === -1 ? all.length : start;
    const end = Math.min(
      from + (options?.maxResults ?? all.length),
      all.length,
    );
    const blobs = all.slice(from, end);
    return {
      blobs,
      continuationToken: end < all.length ? blobs.at(-1)!.blobId : undefined,
    };
  }

  /**
   * A URL naming a blob, how long and for what it may be used. A blob is
   * spread over several Azure blobs, its blocks, so no single URL of the
   * service delivers it; read it through this store instead.
   * @param blobId - The blob.
   * @param expiresIn - Seconds from now.
   * @param permissions - `read` or `delete`.
   * @returns The URL.
   */
  async generateSignedUrl(
    blobId: string,
    expiresIn: number,
    permissions?: "read" | "delete",
  ): Promise<string> {
    if (!(await this.blobExists(blobId))) {
      throw new Error(`Blob not found: ${blobId}`);
    }
    const expires = Date.now() + expiresIn * 1000;
    const perm = permissions ?? "read";
    const url = `${this.container.url}/blobs/${blobId}`;
    return `${url}?expires=${expires}&permissions=${perm}`;
  }

  /**
   * Deletes every block and blob list in the container, e.g. between tests.
   */
  async clear(): Promise<void> {
    for (const prefix of ["blobs/", "blocks/"]) {
      for await (const { name } of this.container.listBlobsFlat({ prefix })) {
        await this.container.deleteBlob(name);
      }
    }
  }
}
