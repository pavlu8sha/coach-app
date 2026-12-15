// jsdom предоставляет генератор случайных чисел, но не SubtleCrypto.
import { webcrypto } from 'node:crypto';
if (!crypto.subtle) Object.defineProperty(crypto, 'subtle', { value: webcrypto.subtle });
