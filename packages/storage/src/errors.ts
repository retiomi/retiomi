// Typed errors for the storage package. Every error names the operation that failed so the UI
// can show something specific and so logs (which never contain plan data) are still useful.

export class StorageError extends Error {
  readonly operation: string;
  constructor(operation: string, message: string, options?: { cause?: unknown }) {
    super(`${operation}: ${message}`, options);
    this.name = 'StorageError';
    this.operation = operation;
  }
}

/** The passphrase does not match the one the envelope was written with. Nothing was decrypted. */
export class WrongPassphraseError extends StorageError {
  constructor(operation = 'decrypt') {
    super(operation, 'wrong passphrase');
    this.name = 'WrongPassphraseError';
  }
}

/** The passphrase is right but the ciphertext or its bound header no longer authenticates: the file was altered or corrupted. */
export class IntegrityError extends StorageError {
  constructor(operation = 'decrypt') {
    super(operation, 'ciphertext failed authentication (altered or corrupted)');
    this.name = 'IntegrityError';
  }
}

/** The bytes are not a planner-encrypted file, or a field in the envelope is missing or malformed. `path` names the field. */
export class EnvelopeFormatError extends StorageError {
  readonly path: string;
  constructor(path: string, message: string) {
    super('parseEnvelope', `${path}: ${message}`);
    this.name = 'EnvelopeFormatError';
    this.path = path;
  }
}

/** A read or write was attempted while the vault is locked. */
export class LockedError extends StorageError {
  constructor(operation: string) {
    super(operation, 'vault is locked');
    this.name = 'LockedError';
  }
}

/** The adapter holds nothing yet: unlock cannot proceed and export has nothing to give. */
export class NoStoredDataError extends StorageError {
  constructor(operation: string) {
    super(operation, 'no household is stored');
    this.name = 'NoStoredDataError';
  }
}

/** `create` was called over an existing household; use `unlock` or `clear` (after user confirmation) instead. */
export class AlreadyInitialisedError extends StorageError {
  constructor(operation: string) {
    super(operation, 'a household is already stored; unlock it or clear it first');
    this.name = 'AlreadyInitialisedError';
  }
}
