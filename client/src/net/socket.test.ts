import { describe, expect, it } from 'vitest';
import {
  conditionsFromQuery,
  DelayLine,
  type LinkConditions,
  PERFECT_LINK,
  Watchdog,
} from './socket';

function line(conditions: LinkConditions, randoms: number[]) {
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const delivered: string[] = [];
  const dl = new DelayLine(
    () => conditions,
    () => now,
    () => randoms.shift() ?? 0,
    // Comme un navigateur : délai tronqué à la milliseconde.
    (fn, ms) => timers.push({ at: now + Math.trunc(ms), fn }),
  );
  return {
    send(label: string) {
      dl.push(() => delivered.push(label));
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = Math.max(now, t.at);
        t.fn();
      }
      now = end;
    },
    delivered,
  };
}

describe('DelayLine', () => {
  it('livre tout de suite sur une connexion parfaite', () => {
    const l = line(PERFECT_LINK, []);
    l.send('a');
    expect(l.delivered).toEqual(['a']);
  });

  it('retarde de la moitié de la latence, plus la gigue, sans changer l’ordre', () => {
    const l = line({ latency: 100, jitter: 40, loss: 0 }, [1, 0, 0.5]);
    l.send('a'); // 50 + 40 = 90 ms
    l.send('b'); // 50 ms, mais après a
    l.send('c'); // 70 ms
    l.advance(60);
    expect(l.delivered).toEqual([]);
    l.advance(30);
    expect(l.delivered).toEqual(['a', 'b', 'c']);
  });

  it('une perte retarde le message et ceux qui suivent, comme TCP', () => {
    const l = line({ latency: 100, jitter: 0, loss: 0.5 }, [0, 0.1, 0, 0.9]); // gigue, perte
    l.send('perdu'); // 50 + 200 ms
    l.send('suivant'); // 50 ms, bloqué derrière
    l.advance(100);
    expect(l.delivered).toEqual([]);
    l.advance(150);
    expect(l.delivered).toEqual(['perdu', 'suivant']);
  });

  it('garde l’ordre même quand l’arrondi des délais le renverserait', () => {
    const l = line({ latency: 100, jitter: 0, loss: 0.5 }, [0, 0.1, 0, 0.9, 0, 0.9]);
    l.send('perdu'); // libéré à 250 ms
    l.advance(0.6);
    l.send('suivant'); // libéré à 250 ms aussi : 249,4 ms, tronqué à 249
    l.advance(10);
    l.send('dernier');
    l.advance(300);
    expect(l.delivered).toEqual(['perdu', 'suivant', 'dernier']);
  });
});

describe('Watchdog', () => {
  it('juge muette une connexion sans trame depuis la limite, pas avant', () => {
    let now = 1000;
    const w = new Watchdog(3000, () => now);
    now += 3000;
    expect(w.silent()).toBe(false);
    now += 1;
    expect(w.silent()).toBe(true);
    w.heard();
    expect(w.silent()).toBe(false);
    now += 2999;
    expect(w.silent()).toBe(false);
  });
});

describe('conditionsFromQuery', () => {
  it('lit lag, jitter et loss (en %), bornés', () => {
    expect(conditionsFromQuery(new URLSearchParams('lag=150&jitter=20&loss=2'))).toEqual({
      latency: 150,
      jitter: 20,
      loss: 0.02,
    });
    expect(conditionsFromQuery(new URLSearchParams('lag=-5&loss=abc&jitter=99999'))).toEqual({
      latency: 0,
      jitter: 500,
      loss: 0,
    });
  });
});
