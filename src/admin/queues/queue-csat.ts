import type { components } from '@/core/api/generated/openapi';

/**
 * The queue's CSAT settings: the `csat` member of CreateQueueRequest, UpdateQueueRequest and QueueDto.
 * One mapping between the queue form's three CSAT fields and that object, in both directions.
 */
export type QueueCsatConfig = components['schemas']['QueueCsatConfigDto'];

/** `auto` is the form's name for `preferredChannel: null` (the engine picks the channel). */
export const CSAT_PREFERRED_CHANNELS = ['auto', 'voice', 'webchat', 'email', 'sms'] as const;
export type CsatPreferredChannelOption = (typeof CSAT_PREFERRED_CHANNELS)[number];

// The range the Platform API accepts for csat.samplingRatePercent; outside it the API answers 400.
export const CSAT_SAMPLING_RATE_MAX = 100;

export interface QueueCsatFormValues {
  csatEnabled: boolean;
  csatPreferredChannel: CsatPreferredChannelOption;
  csatSamplingRatePercent: string;
}

/** What a queue with no stored config (`csat` null or absent) shows: off, automatic channel, 100 %. */
export const CSAT_FORM_DEFAULTS: Readonly<QueueCsatFormValues> = {
  csatEnabled: false,
  csatPreferredChannel: 'auto',
  csatSamplingRatePercent: '100',
};

/** A whole number from 0 to 100; an empty field is refused. */
export function isCsatSamplingRateAccepted(value: string): boolean {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) && Number(trimmed) <= CSAT_SAMPLING_RATE_MAX;
}

function toChannelOption(channel: string | null): CsatPreferredChannelOption {
  const option = CSAT_PREFERRED_CHANNELS.find((c) => c !== 'auto' && c === channel);
  return option ?? 'auto';
}

/** Form values for a loaded `QueueDto.csat`; a `null` or absent member (an older Platform omits it) reads as the defaults. */
export function csatFormValuesFromDto(
  csat: QueueCsatConfig | null | undefined,
): QueueCsatFormValues {
  if (!csat) return { ...CSAT_FORM_DEFAULTS };
  return {
    csatEnabled: csat.enabled,
    csatPreferredChannel: toChannelOption(csat.preferredChannel),
    csatSamplingRatePercent: String(csat.samplingRatePercent),
  };
}

function sameCsatValues(a: QueueCsatFormValues, b: QueueCsatFormValues): boolean {
  return (
    a.csatEnabled === b.csatEnabled &&
    a.csatPreferredChannel === b.csatPreferredChannel &&
    Number(a.csatSamplingRatePercent.trim()) === Number(b.csatSamplingRatePercent.trim())
  );
}

/**
 * The `csat` member of the request body, or `undefined` to omit it. It is sent when the queue had a stored config
 * or when any CSAT field differs from what the form opened with, so an untouched queue with no config keeps `null`
 * (an absent member keeps the stored value). `promptTemplateId` has no control: the loaded value is sent back
 * unchanged, and it is `null` on create or when the loaded `csat` was `null`.
 */
export function csatToApi(
  values: QueueCsatFormValues,
  loaded: QueueCsatConfig | null | undefined,
): QueueCsatConfig | undefined {
  if (!loaded && sameCsatValues(values, csatFormValuesFromDto(loaded))) return undefined;
  return {
    enabled: values.csatEnabled,
    preferredChannel: values.csatPreferredChannel === 'auto' ? null : values.csatPreferredChannel,
    promptTemplateId: loaded?.promptTemplateId ?? null,
    samplingRatePercent: Number(values.csatSamplingRatePercent.trim()),
  };
}
