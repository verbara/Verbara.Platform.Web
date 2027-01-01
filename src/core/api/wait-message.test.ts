import { describe, expect, it } from 'vitest';
import { TEST_LOCALES, createLocaleI18n, type TestLocale } from '@/test/locale-i18n';
import { retryAfterSecondsOf } from './api-error';
import { waitMessage } from './wait-message';

/** The whole text of each case, written out: the number, its unit and its plural form. */
const EXPECTED: Record<TestLocale, readonly (readonly [string | null, string])[]> = {
  'en-US': [
    ['1', 'Wait 1 second and try again.'],
    ['60', 'Wait 60 seconds and try again.'],
    ['120', 'Wait 120 seconds and try again.'],
    ['121', 'Wait 3 minutes and try again.'],
    ['180', 'Wait 3 minutes and try again.'],
    ['181', 'Wait 4 minutes and try again.'],
    ['900', 'Wait 15 minutes and try again.'],
    [null, 'Wait a moment and try again.'],
  ],
  'es-419': [
    ['1', 'Espera 1 segundo e inténtalo de nuevo.'],
    ['60', 'Espera 60 segundos e inténtalo de nuevo.'],
    ['120', 'Espera 120 segundos e inténtalo de nuevo.'],
    ['121', 'Espera 3 minutos e inténtalo de nuevo.'],
    ['180', 'Espera 3 minutos e inténtalo de nuevo.'],
    ['181', 'Espera 4 minutos e inténtalo de nuevo.'],
    ['900', 'Espera 15 minutos e inténtalo de nuevo.'],
    [null, 'Espera un momento e inténtalo de nuevo.'],
  ],
  'pt-BR': [
    ['1', 'Aguarde 1 segundo e tente novamente.'],
    ['60', 'Aguarde 60 segundos e tente novamente.'],
    ['120', 'Aguarde 120 segundos e tente novamente.'],
    ['121', 'Aguarde 3 minutos e tente novamente.'],
    ['180', 'Aguarde 3 minutos e tente novamente.'],
    ['181', 'Aguarde 4 minutos e tente novamente.'],
    ['900', 'Aguarde 15 minutos e tente novamente.'],
    [null, 'Aguarde um momento e tente novamente.'],
  ],
};

function expectedFor(lng: TestLocale, header: string | null): string | undefined {
  return EXPECTED[lng].find(([value]) => value === header)?.[1];
}

describe.each(TEST_LOCALES)('waitMessage in %s', (lng) => {
  it.each(EXPECTED[lng])(
    'WaitMessage_ShouldNameTheTimeInItsUnit_WhenRetryAfterIs %s',
    async (header, text) => {
      const i18n = await createLocaleI18n(lng);
      expect(waitMessage(retryAfterSecondsOf(header), i18n.t)).toBe(text);
    },
  );

  it.each(['0', '-5', '1.5', 'Wed, 30 Dec 2026 02:53:08 GMT', ''])(
    'WaitMessage_ShouldGiveNoNumber_WhenRetryAfterIs "%s"',
    async (header) => {
      const i18n = await createLocaleI18n(lng);
      const text = waitMessage(retryAfterSecondsOf(header), i18n.t);
      expect(text).toBe(expectedFor(lng, null));
      expect(text).not.toMatch(/\d/);
    },
  );

  // A million minutes is the `many` plural category in es-419 and pt-BR; one minute is never
  // rendered (seconds go up to 120), but its form exists for the parity gate.
  it('WaitMessage_ShouldUseThePlural_WhenTheNumberIsAMillion', async () => {
    const i18n = await createLocaleI18n(lng);
    const unit = { 'en-US': 'minutes', 'es-419': 'minutos', 'pt-BR': 'minutos' }[lng];
    expect(waitMessage(60_000_000, i18n.t)).toContain(`1000000 ${unit}`);
  });

  it('WaitMessage_ShouldReadTheCommonTexts_WhenTheCallersNamespaceIsAnother', async () => {
    const i18n = await createLocaleI18n(lng);
    expect(waitMessage(60, i18n.getFixedT(null, 'admin'))).toBe(expectedFor(lng, '60'));
  });
});
