<!--
@license
Copyright (c) rljson

Use of this source code is governed by terms that can be
found in the LICENSE file in the root of this package.
-->

# Store blobs in Azure Blob Storage

## Motivation

- `@rljson/bs` keeps blobs in memory, `@rljson/bs-fs` on a local disk
- A service in Azure needs a store that survives restarts and moves of its
  container, and that it reaches without a key or a password
- `@rljson/bs-azure-blob` is that store: the `Bs` interface on an Azure
  Blob Storage container, signed in with Microsoft Entra ID

## Strategy

- Take the layout of `bs-fs`: one entry per block, one JSON list per
  blob, with Azure blobs instead of files
- Reuse the block helpers of `@rljson/bs` (`writeBlocks`, `readBlocks`,
  `streamBlocks`, `verifyBlob`) instead of cutting blobs anew
- Prove it with the shared conformance tests of `@rljson/bs`, run against
  the emulator Azurite

## The layout in the container

```mermaid
flowchart LR
  blob["setBlob(content)"] --> cut["blocks of @rljson/bs"]
  cut --> blocks["blocks/&lt;blockId&gt;"]
  cut --> list["blobs/&lt;blobId&gt;.json<br/>metadata: size, createdat"]
```

- Each block is stored once, however many blobs contain it
- Blocks and lists are written with `If-None-Match: *`: the same content
  stored from several places at once is written once
- Size and creation time are also in the metadata of the list, so
  `listBlobs` needs no download
- Deleting a blob deletes its list; its blocks stay

## Signing in

- `BsAzureBlob.withEntra({ containerUrl, clientId? })` uses the default
  Azure credential: a workload identity, a managed identity, environment
  variables or the Azure CLI
- `clientId` picks a user-assigned or workload identity; without it,
  `AZURE_CLIENT_ID` of the environment is used
- `BsAzureBlob.fromConnectionString(connectionString, containerName)`
  connects with a key, e.g. `azuriteConnectionString` for Azurite

## Details found on the way

- The conformance tests order `listBlobs` like the other stores
  (`localeCompare`), the service orders by bytes; `listBlobs` therefore
  reads all names with their metadata and orders them itself
- An answer to a HEAD request has no body; the error code, e.g.
  `BlobNotFound`, is then only in the header `x-ms-error-code`.
  `BsAzureBlob.errorCode` reads both, so a missing container is not
  reported as a missing blob

## Result

- 41 conformance tests and 14 own tests pass against Azurite, coverage
  100 %
- The workflow on `main` starts Azurite in Docker and runs the build with
  the tests

## Open Points

- No garbage collection of blocks no blob lists any more
- `generateSignedUrl` names the blob, its expiry and its permission, but
  carries no SAS token: a blob is spread over several Azure blobs
- `listBlobs` suits thousands of blobs, not millions
- The conformance tests are a copy; keeping them in sync with an
  `installConformanceTests` script like `bs-fs` is open
