# Changelog

## Unreleased

- The test of the version file imports it with its extension, so `tsc`
  accepts it.

## 0.1.0

- `BsAzureBlob`: the `Bs` interface of `@rljson/bs` on an Azure Blob
  Storage container. Blocks under `blocks/`, block lists under `blobs/`,
  each written only once.
- `BsAzureBlob.withEntra` signs in with Microsoft Entra ID through the
  default Azure credential, optionally with the client ID of an identity;
  `BsAzureBlob.fromConnectionString` with a connection string, e.g. for
  Azurite (`azuriteConnectionString`).
- Passes the conformance tests of `@rljson/bs` against Azurite.
