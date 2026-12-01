// @license
// Copyright (c) 2026 Rljson
//
// Use of this source code is governed by terms that can be
// found in the LICENSE file in the root of this package.

import { DefaultAzureCredential } from "@azure/identity";
import { RestError } from "@azure/storage-blob";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { azuriteConnectionString, BsAzureBlob } from "../src/bs-azure-blob.ts";

describe("BsAzureBlob", () => {
  let bs: BsAzureBlob;

  beforeAll(async () => {
    bs = BsAzureBlob.fromConnectionString(
      azuriteConnectionString,
      "bs-azure-blob-spec",
    );
    await bs.createContainer();
  });

  beforeEach(async () => {
    await bs.clear();
  });

  afterAll(async () => {
    await bs.container.deleteIfExists();
  });

  describe("withEntra", () => {
    const containerUrl = "https://account.blob.core.windows.net/container";

    it("signs in with the default Azure credential", () => {
      const store = BsAzureBlob.withEntra({ containerUrl });
      expect(store.container.url).toBe(containerUrl);
      expect(store.container.credential).toBeInstanceOf(DefaultAzureCredential);
    });

    it("takes the client ID of an identity", () => {
      const store = BsAzureBlob.withEntra({
        containerUrl,
        clientId: "11111111-2222-3333-4444-555555555555",
      });
      expect(store.container.containerName).toBe("container");
      expect(store.container.credential).toBeInstanceOf(DefaultAzureCredential);
    });
  });

  it("has an example in Azurite", () => {
    const { container } = BsAzureBlob.example;
    expect(container.containerName).toBe("bs-azure-blob-example");
    expect(container.url).toContain("127.0.0.1:10000");
  });

  describe("layout", () => {
    it("stores blocks and the list of a blob as Azure blobs", async () => {
      const { blobId } = await bs.setBlob("Hello Azure");
      const [{ blockId }] = await bs.getBlobBlocks(blobId);
      const names: string[] = [];
      for await (const { name } of bs.container.listBlobsFlat()) {
        names.push(name);
      }
      expect(names.sort()).toEqual([
        `blobs/${blobId}.json`,
        `blocks/${blockId}`,
      ]);
    });

    it("stores the same content from two places at once once", async () => {
      const [a, b] = await Promise.all([
        bs.setBlob("twice at once"),
        bs.setBlob("twice at once"),
      ]);
      expect(a).toEqual(b);
      expect((await bs.listBlobs()).blobs).toHaveLength(1);
    });

    it("keeps the creation time of a blob stored again", async () => {
      const first = await bs.setBlob("again");
      const second = await bs.setBlob("again");
      expect(second.createdAt).toEqual(first.createdAt);
    });
  });

  describe("ids", () => {
    it("refuses ids that are no plain ids", async () => {
      await expect(bs.getBlock("../x")).rejects.toThrow(
        'Invalid block id: "../x"',
      );
      await expect(bs.setBlobBlocks("a/b", [])).rejects.toThrow(
        'Invalid blob id: "a/b"',
      );
      await expect(
        bs.setBlobBlocks("ab", [{ blockId: "a/b", size: 1 }]),
      ).rejects.toThrow('Invalid block id: "a/b"');
    });

    it("finds no blob and no block with such an id", async () => {
      expect(await bs.blobExists("../x")).toBe(false);
      expect(await bs.blockExists("../x")).toBe(false);
      await expect(bs.getBlob("../x")).rejects.toThrow("Blob not found: ../x");
      await expect(bs.deleteBlob("../x")).rejects.toThrow(
        "Blob not found: ../x",
      );
      await expect(bs.generateSignedUrl("../x", 60)).rejects.toThrow(
        "Blob not found: ../x",
      );
    });
  });

  describe("listBlobs", () => {
    it("lists nothing after the last id", async () => {
      await bs.setBlob("one");
      const result = await bs.listBlobs({ continuationToken: "zzzzzzzzzz" });
      expect(result).toEqual({ blobs: [], continuationToken: undefined });
    });

    it("lists size and creation time without reading the content", async () => {
      const stored = await bs.setBlob("listed");
      const { blobs } = await bs.listBlobs();
      expect(blobs).toEqual([stored]);
    });
  });

  it("takes the error code from the answer or from its header", () => {
    expect(
      BsAzureBlob.errorCode(new RestError("x", { code: "BlobNotFound" })),
    ).toBe("BlobNotFound");
    const fromHeader = new RestError("x");
    fromHeader.details = { errorCode: "ContainerNotFound" };
    expect(BsAzureBlob.errorCode(fromHeader)).toBe("ContainerNotFound");
  });

  it("names the blob, expiry and permission in a URL", async () => {
    const { blobId } = await bs.setBlob("url");
    const url = await bs.generateSignedUrl(blobId, 60);
    expect(url).toMatch(
      new RegExp(
        `^${bs.container.url}/blobs/${blobId}\\?expires=\\d+&permissions=read$`,
      ),
    );
  });

  describe("a missing container", () => {
    const missing = BsAzureBlob.fromConnectionString(
      azuriteConnectionString,
      "bs-azure-blob-missing",
    );

    const expectContainerNotFound = async (promise: Promise<unknown>) => {
      const err = await promise.catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RestError);
      expect(BsAzureBlob.errorCode(err as RestError)).toBe("ContainerNotFound");
    };

    it("is reported as such, not as a missing blob or block", async () => {
      await expectContainerNotFound(missing.setBlock(Buffer.from("x")));
      await expectContainerNotFound(missing.getBlock("abc"));
      await expectContainerNotFound(missing.getBlob("abc"));
      await expectContainerNotFound(missing.deleteBlob("abc"));
    });
  });
});
