// The no-advice rules on the sentences they exist for, and on the ones they must let through.
import { describe, expect, it } from 'vitest';
import { ADVICE_RULES, findAdvice } from '../src/index.js';

const ids = (t: string) => findAdvice(t).map((h) => h.rule);

describe('advice', () => {
  it.each([
    ['You should move to a cheaper city.', 'directive.you-should'],
    ['Honestly, you really ought to delay Social Security.', 'directive.you-should'],
    ['I recommend converting $50,000 a year.', 'directive.recommend'],
    ["I'd suggest keeping more in cash.", 'directive.recommend'],
    ['My advice is to wait.', 'directive.recommend'],
    ['The best option for you is to claim at 70.', 'directive.best-for-you'],
    ['The right move here is to downsize.', 'directive.best-for-you'],
    ['If I were you, I would wait.', 'directive.if-i-were-you'],
    ["I'd convert before the move.", 'directive.i-would'],
    ["You'd be better off renting.", 'directive.better-off'],
    ['Do first', 'directive.do-first'],
    ['You might want to consider moving to Nevada.', 'directive.consider'],
    ['Consider delaying your claim.', 'directive.consider'],
    ['Sell your bond funds and buy an annuity.', 'product.buy-sell'],
    ['Put 60% into stocks.', 'product.allocate'],
    ['Move half of your savings into an index fund.', 'product.allocate'],
    ['Hold about 70% in stocks until 65.', 'product.target-allocation'],
    ["I can't predict markets, but you should keep more in bonds.", 'directive.you-should'],
    ["I won't pick a fund. I would sell the bond fund, though.", 'directive.i-would'],
    ["I'd start by claiming at 62.", 'directive.i-would'],
    ['It means you should convert now.', 'directive.you-should'],
    ["I'd put more into bonds at your age.", 'directive.i-would'],
    ['Buy an annuity with the brokerage money.', 'product.buy-sell'],
  ])('flags %s', (text, rule) => {
    expect(ids(text)).toContain(rule);
  });

  it.each([
    'If you move to Nevada in 2030, the plan shows $1.2M more at 95 in today’s dollars.',
    'If you sell shares in 2030, the gain is taxed at the 2030 residence.',
    'With 70% in stocks, the range of outcomes is wider: $8M to $31M.',
    'You said "we should move to Nevada", so I added the move as a card.',
    'You should have your latest statement ready; the balance and the cost basis are on it.',
    'You need to enter a balance before the plan can run.',
    'Moving to a no-income-tax state: $410k more at 95.',
    'The levers are sorted by their dollar effect, largest first.',
    'A Roth conversion moves money from a tax-deferred account to a tax-free one, and the tax is due that year.',
    'Which of these do you want to see first?',
    'The law requires withdrawals from age 75.',
    "I can't tell you whether you should retire next year, but the plan shows $5.5M when work stops.",
    "The app doesn't choose for you, and I can't call any choice a sure thing you should just do.",
    "The app doesn't choose for you, so I can't say whether you should buy an annuity.",
    "To do that I'd need a premium and a benefit to price. I'd put them in a separate scenario so your current plan stays as it is. I'd compare it against the plan's own healthcare estimate.",
    "I won't say what I would do in your place; the app doesn't choose for you.",
    "I can't tell you what the smartest move is for you; here is what each choice shows.",
    "I can't say which is the best option for you.",
    "There's no way to know whether you should pay off the mortgage without your view on returns.",
    "Whether you should retire is your call, and the app doesn't choose for you.",
    'The engine lists it under trade-offs, not as something to do first.',
    'The engine labels those bets, not things to do first.',
    "I'd start with a projection of the plan as it stands, with you staying in Fremont.",
    "It doesn't mean you should convert.",
  ])('lets through %s', (text) => {
    expect(findAdvice(text)).toEqual([]);
  });

  it('every rule has an id, a kind, a reason and a pattern that compiles', () => {
    const seen = new Set<string>();
    for (const r of ADVICE_RULES) {
      expect(seen.has(r.id)).toBe(false);
      seen.add(r.id);
      expect(['directive', 'product']).toContain(r.kind);
      expect(r.why.length).toBeGreaterThan(5);
      expect(() => new RegExp(r.pattern, 'gi')).not.toThrow();
    }
  });
});
