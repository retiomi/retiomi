// The web app and the proxy each declare the completion wire shapes (the apps share no package, and the proxy's
// README is the contract). These checks fail typecheck the moment the two declarations drift apart in either
// direction, and the provider list is compared at run time.
import { describe, expect, it } from 'vitest';
import type * as Proxy from '../../proxy/src/providers/types.js';
import { PROVIDER_NAMES as PROXY_PROVIDERS } from '../../proxy/src/providers/types.js';
import type * as Web from '../src/assistant/types.js';
import { PROVIDER_NAMES } from '../src/assistant/types.js';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const same = <T extends true>(_: T) => _;

same<Same<Web.Part, Proxy.ContentPart>>(true);
same<Same<Web.WireMessage, Proxy.Message>>(true);
same<Same<Web.ToolDef, Proxy.ToolDef>>(true);
same<Same<Omit<Web.CompletionRequest, 'tier'>, Proxy.CompletionRequest>>(true);
same<Same<Web.CompletionResponse, Proxy.CompletionResponse>>(true);
same<Same<Web.ProviderName, Proxy.ProviderName>>(true);

describe('wire contract', () => {
  it('the web app and the proxy name the same providers in the same order', () => {
    expect([...PROVIDER_NAMES]).toEqual([...PROXY_PROVIDERS]);
  });
});
