<!--
@license
Copyright (c) rljson

Use of this source code is governed by terms that can be
found in the LICENSE file in the root of this package.
-->

# @rljson/bs-azure-blob

[![CI](https://github.com/rljson/bs-azure-blob/actions/workflows/quick_check.yaml/badge.svg)](https://github.com/rljson/bs-azure-blob/actions/workflows/quick_check.yaml)
[![npm](https://img.shields.io/npm/v/@rljson/bs-azure-blob.svg)](https://www.npmjs.com/package/@rljson/bs-azure-blob)

Content-addressed blob storage on Azure Blob Storage, signed in with
Microsoft Entra ID. It implements the `Bs` interface of
[`@rljson/bs`](https://github.com/rljson/bs).

## Motivation

`@rljson/bs` stores blobs in memory and `@rljson/bs-fs` on a local disk.
A service running in Azure needs a store that survives restarts and moves
of its container, and that it reaches without keeping a key or a
password. `BsAzureBlob` keeps the blobs in an Azure Blob Storage container
and signs in with the identity of the service: a workload identity, a
managed identity or a signed-in Azure CLI.

## Installation

```bash
pnpm add @rljson/bs-azure-blob
```

## Usage

Sign in with Microsoft Entra ID to a container that exists. The identity
needs the role *Storage Blob Data Contributor* on it.

```ts
import { BsAzureBlob } from '@rljson/bs-azure-blob';

const bs = BsAzureBlob.withEntra({
  containerUrl: 'https://myaccount.blob.core.windows.net/mycontainer',
  // Optional: the client ID of a user-assigned or workload identity.
  // Without it, AZURE_CLIENT_ID of the environment is used.
  clientId: '00000000-0000-0000-0000-000000000000',
});

const { blobId } = await bs.setBlob('Hello Azure');
const { content } = await bs.getBlob(blobId);
console.log(content.toString());
```

It prints:

```text
Hello Azure
```

For the emulator [Azurite](https://github.com/Azure/Azurite) or an account
key, use a connection string:

```ts
import { azuriteConnectionString, BsAzureBlob } from '@rljson/bs-azure-blob';

const bs = BsAzureBlob.fromConnectionString(azuriteConnectionString, 'test');
await bs.createContainer();
```

## Limitations

- Deleting a blob deletes its list only; its blocks stay, as other blobs
  may contain them. There is no garbage collection of unlisted blocks yet.
- `listBlobs` reads the names and metadata of all matching lists and
  orders them by id, like the other stores of `@rljson/bs`. It suits
  containers with thousands of blobs, not millions.
- `generateSignedUrl` returns a URL that names the blob, its expiry and
  its permission, but no SAS token: a blob is spread over several Azure
  blobs, so no single URL of the service delivers it.
- `createContainer` needs the right to create containers, which a
  *Storage Blob Data Contributor* on one container does not have.

## How it works

Every blob is stored as blocks, cut where the content decides (see
`@rljson/bs`). In the container:

- `blocks/<blockId>` — the bytes of one block, stored once however many
  blobs contain it
- `blobs/<blobId>.json` — the list of a blob's blocks; its size and
  creation time are also in the metadata of the Azure blob, so listing
  needs no download

Blocks and lists are written only if they do not exist yet (`If-None-Match:
*`), so the same content can be stored from several places at once.

## Status

Before 1.0 — the API may change between minor versions.

## Contributing

The tests run against Azurite on port 10000:

```bash
docker run -d --name azurite -p 10000:10000 mcr.microsoft.com/azure-storage/azurite azurite-blob --blobHost 0.0.0.0 --skipApiVersionCheck --loose
pnpm test
```

`test/bs-conformance.spec.ts` and its goldens are copies of the shared
tests of `@rljson/bs`; change them there. See the guides in
[doc/en/guides](doc/en/guides).

## License

MIT — see [LICENSE](LICENSE).
