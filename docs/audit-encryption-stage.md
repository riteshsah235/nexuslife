# Retained audit encryption: design stage

Current audit rows are hash-linked, owner-filtered in the UI and retained after
workspace deletion. They are not field-encrypted. Source/subject identifiers may
remain readable to a database operator. Existing privacy text says so. The
staged content adapter must not be extended to audit by adding one collection
name: its key-deletion/export assumptions are different.

## Separate retention key domain

A future implementation should use a separate random owner audit data key,
wrapped under an audit retention master key, with explicit version and AAD
binding to owner, collection, row ID, sequence and immutable public hash fields.
The normal workspace key must not be required to decrypt retained audit after
workspace deletion. The audit key then remains personal-data retention, not
cryptographic erasure, and needs its own documented retention/deletion policy.
A server-managed retention key is not KMS or protection from an operator with
both keys and database access. No new service/account is needed for the design;
a hosted KMS or independent review is a separate approved deployment decision.

Keep the existing plaintext hash computation semantics for old rows unless a
new hash version is specified. Encryption of details should not silently
recompute history. A compatible reader decrypts before verifying the original
canonical hash. Legacy and encrypted rows need explicit format/version handling.
Per-owner deletion cannot simply remove middle rows in the global hash chain.
A replacement chain or tombstone design needs its own versioned verification
and retention disclosure. Do not claim complete audit erasure or compliance.

## Migration prerequisites

- Inventory system-owned audit entries as well as normal owner entries.
- Separate key permissions and purpose-bound access, rotation and backup.
- Authenticated envelopes reject row/owner/key relocation and extra plaintext.
- Bounded maintenance migration with definition-bound checkpoint and rollback.
- Verify the complete chain before, during and after each acceptance migration.
- Synthetic tests for owner deletion, export, key rotation, missing/corrupt keys,
  crash/reopen, restore and mixed legacy/encrypted rows.
- Test API behavior after workspace deletion/recreation without exposing another
  owner or retained history under a newly issued identity.
- Document how long the keys, logs and backups remain, and who can decrypt.

This document is not an implemented encryption feature or a live migration.
The live disclosure remains unchanged. Before that larger change, recursively
redacting bounded audit details is useful defense in depth, but cannot remove
identifiers needed for debugging or make existing history anonymous.
