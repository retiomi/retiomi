# @planner/storage

Where the household's data lives and how it is protected.

## What is stored

One record: the whole household as the app defines it (the plan, the assistant's memory, the household's decisions), serialised as JSON and encrypted. The storage layer never looks inside it. There is no second copy anywhere.

## Where

In the browser, in IndexedDB: database `planner`, object store `household`, one record under the key `current`. The record is the encrypted file bytes plus the time they were written. Nothing is ever sent to a server: the proxy that serves packs and forwards assistant calls has no database and no storage of household data, and this package has no network code at all. A `MemoryStore` exists for tests and for a "try without saving" mode where nothing survives the tab.

## How it is protected

The household chooses a passphrase. From it the app derives a key with PBKDF2-SHA256 (600,000 iterations, a random 16-byte salt), splits that with HKDF-SHA256 into an AES-GCM-256 key and a 32-byte check value, and encrypts the record with AES-GCM under a fresh random 12-byte nonce on every save. The check value lets the app tell a wrong passphrase (`WrongPassphraseError`) from a file that was altered (`IntegrityError`); neither case ever returns garbage. The format name, version, key-derivation parameters and schema version are bound into the authentication tag, so editing them in the file also fails. All parameters travel inside the file so the defaults can be raised later without breaking old files. The app auto-locks after inactivity; locking drops the key and the decrypted record from memory.

The export file is the stored record byte for byte. It starts with the line `planner-encrypted v1` followed by one JSON document with base64 fields, so it is recognisable in a text editor and useless without the passphrase.

## A lost passphrase

Nobody can recover it: there is no account, no server copy and no reset. If the passphrase is lost, the plan is unrecoverable, except from an export file whose passphrase is still known. The app should offer an export after every material change and say this plainly in the interface.

## Using it

`Vault.open(adapter)` gives a locked vault. On first run `create(passphrase, initial)`; afterwards `unlock(passphrase)`. `get()` reads the in-memory record; `set(value)` encrypts and saves before resolving. `lock()` forgets the key. `exportFile()` returns the file bytes; `importFile(bytes, passphrase)` replaces the stored record (confirm with the user first and offer an export: it overwrites). `changePassphrase(old, new)` re-encrypts under a new salt. `autoLock(vault, { afterMs })` locks after inactivity; call `touch()` on user input. `clear()` on an adapter deletes the record and is called only after the user has explicitly confirmed.
