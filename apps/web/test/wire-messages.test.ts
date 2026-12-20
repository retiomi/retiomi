// A reply with no content was saved and made every later request in that conversation a 400 (the proxy refuses a
// message with no parts). The wire drops empty parts and messages and joins what that leaves side by side.
import { describe, expect, it } from 'vitest';
import { assistantBodySchema } from '../../proxy/src/assistant.js';
import { wireMessages } from '../src/assistant/client.js';
import type { WireMessage } from '../src/assistant/types.js';

describe('wireMessages', () => {
  const saved: WireMessage[] = [
    { role: 'user', content: [{ type: 'text', text: 'we have a 401k' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'plan.read', input: {} }], opaque: 'x' },
    { role: 'user', content: [{ type: 'tool_result', toolUseId: 't1', content: '{}' }] },
    { role: 'assistant', content: [] },
    { role: 'user', content: [{ type: 'text', text: 'what info is missing?' }] },
    { role: 'assistant', content: [{ type: 'text', text: '  ' }] },
  ];

  it('the saved conversation as it was is refused by the proxy', () => {
    expect(assistantBodySchema.safeParse({ tier: 'small', messages: saved }).success).toBe(false);
  });

  it('after the wire step the proxy accepts it, roles alternate, nothing real is lost', () => {
    const wire = wireMessages(saved);
    expect(assistantBodySchema.safeParse({ tier: 'small', messages: wire }).success).toBe(true);
    expect(wire.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(wire[2]!.content).toEqual([{ type: 'tool_result', toolUseId: 't1', content: '{}' }, { type: 'text', text: 'what info is missing?' }]);
    expect(wire[1]!.opaque).toBe('x');
  });
});
