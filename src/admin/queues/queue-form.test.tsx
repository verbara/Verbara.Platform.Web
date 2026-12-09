import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { components } from '@/core/api/generated/openapi';
import { nthCall } from '@/test/defined';
import fixture from './__fixtures__/queue-csat-config.json';

const queueHooks = vi.hoisted(() => ({
  queue: undefined as unknown,
  updateMutate: vi.fn(),
  createMutate: vi.fn(),
}));

vi.mock('@/core/api/hooks/use-queues', () => ({
  useQueues: () => ({ data: [] }),
  useQueue: () => ({ data: queueHooks.queue }),
  useUpdateQueue: () => ({ mutate: queueHooks.updateMutate }),
  useCreateQueue: () => ({ mutate: queueHooks.createMutate }),
  useDeleteQueue: () => ({ mutate: vi.fn() }),
}));

vi.mock('@/core/api/hooks/use-agents', () => ({
  useAgents: () => ({ data: [] }),
}));

vi.mock('@/core/api/hooks/use-queue-members', () => ({
  useQueueMembers: () => ({ data: [] }),
  useAddQueueMember: () => ({ mutate: vi.fn() }),
  useRemoveQueueMember: () => ({ mutate: vi.fn() }),
  useQueueMemberPause: () => ({ mutate: vi.fn() }),
  useQueueMemberResume: () => ({ mutate: vi.fn() }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue?: string) => defaultValue ?? key,
    i18n: { changeLanguage: vi.fn() },
  }),
}));

import { QueueForm } from './queue-form';
import QueueDetailPage from './queue-detail';
import QueuesPage from './queues-page';
import type { QueueCsatConfig } from './queue-csat';

type QueueDto = components['schemas']['QueueDto'];

const onSubmit = vi.fn();

/** The host fixture's `csat` object: `{ enabled: true, preferredChannel: "email", samplingRatePercent: 30 }`. */
const FIXTURE_CSAT = (JSON.parse(fixture.csat) as { csat: QueueCsatConfig }).csat;
const CHANNELS = ['auto', 'voice', 'webchat', 'email', 'sms'] as const;

function renderWithWrapUp(defaultWrapUpSeconds: string) {
  render(
    <QueueForm
      open
      mode="edit"
      onOpenChange={() => {}}
      onSubmit={onSubmit}
      defaultValues={{ name: 'Support', defaultWrapUpSeconds }}
    />,
  );
}

function renderForm(props: { mode?: 'create' | 'edit'; csat?: QueueCsatConfig | null } = {}) {
  const { mode = 'edit', csat } = props;
  return render(
    <QueueForm
      open
      mode={mode}
      onOpenChange={() => {}}
      onSubmit={onSubmit}
      csat={csat}
      defaultValues={{ name: 'Support' }}
    />,
  );
}

async function openCsatTab() {
  fireEvent.click(screen.getByTestId('queue-form-csat-tab'));
  await screen.findByTestId('queue-form-csat-sampling-rate');
}

async function chooseChannel(channel: (typeof CHANNELS)[number]) {
  fireEvent.click(screen.getByTestId('queue-form-csat-preferred-channel'));
  const option = await screen.findByTestId(`queue-form-csat-preferred-channel-${channel}`);
  fireEvent.pointerDown(option);
  fireEvent.click(option);
  await waitFor(() =>
    expect(screen.getByTestId('queue-form-csat-preferred-channel')).toHaveTextContent(
      `admin:queues.csat.preferredChannelOptions.${channel}`,
    ),
  );
}

function setRate(value: string) {
  fireEvent.change(screen.getByTestId('queue-form-csat-sampling-rate'), { target: { value } });
}

function submit() {
  fireEvent.click(screen.getByTestId('queue-form-submit'));
}

/** The second argument of the form's submit: the body's `csat` member, or `undefined` when it is omitted. */
async function submittedCsat(): Promise<QueueCsatConfig | undefined> {
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  return nthCall(onSubmit)[1] as QueueCsatConfig | undefined;
}

function expectCsatShows(values: { enabled: boolean; channel: string; rate: string }) {
  expect(screen.getByTestId('queue-form-csat-enabled')).toHaveAttribute(
    'aria-checked',
    String(values.enabled),
  );
  expect(screen.getByTestId('queue-form-csat-preferred-channel')).toHaveTextContent(
    `admin:queues.csat.preferredChannelOptions.${values.channel}`,
  );
  expect(screen.getByTestId('queue-form-csat-sampling-rate')).toHaveValue(Number(values.rate));
}

describe('QueueForm wrap-up seconds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('QueueForm_ShouldBlockSubmitAndShowTheWrapUpTab_WhenWrapUpIsAboveTheMaximum', async () => {
    renderWithWrapUp('601');

    fireEvent.click(screen.getByTestId('queue-form-submit'));

    expect(await screen.findByTestId('queue-form-wrap-up-seconds-error')).toHaveTextContent(
      'admin:queues.validation.wrapUpSecondsRange',
    );
    expect(screen.getByTestId('queue-form-wrap-up-seconds')).toHaveAttribute('max', '600');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each(['0', '600'])('QueueForm_ShouldSubmit_WhenWrapUpIs %s', async (value) => {
    renderWithWrapUp(value);

    fireEvent.click(screen.getByTestId('queue-form-submit'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ defaultWrapUpSeconds: value });
  });
});

describe('QueueForm customer satisfaction tab', () => {
  const fetchStub = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('QueueForm_ShouldSendTheFixtureCsat_WhenTheAdminTurnsCsatOnWithEmailAt30', async () => {
    renderForm({ csat: null });
    await openCsatTab();
    expectCsatShows({ enabled: false, channel: 'auto', rate: '100' });

    fireEvent.click(screen.getByTestId('queue-form-csat-enabled'));
    await chooseChannel('email');
    setRate('30');
    submit();

    expect(await submittedCsat()).toEqual(FIXTURE_CSAT);
    expect(FIXTURE_CSAT).toEqual({
      enabled: true,
      preferredChannel: 'email',
      samplingRatePercent: 30,
    });
  });

  it('QueueForm_ShouldShowTheSavedValues_WhenAnEditedQueueIsReopened', async () => {
    const first = renderForm({ csat: null });
    await openCsatTab();
    fireEvent.click(screen.getByTestId('queue-form-csat-enabled'));
    await chooseChannel('email');
    setRate('30');
    submit();
    const saved = await submittedCsat();
    first.unmount();

    renderForm({ csat: saved });
    await openCsatTab();

    expectCsatShows({ enabled: true, channel: 'email', rate: '30' });
  });

  it.each(['150', '101', '-1', '2.5', ''])(
    'QueueForm_ShouldBlockSubmitAndShowTheCsatTab_WhenTheRateIs "%s"',
    async (value) => {
      renderForm({ csat: FIXTURE_CSAT });
      await openCsatTab();
      setRate(value);
      // Submit from another tab: the refused field's tab is opened.
      fireEvent.click(screen.getByText('admin:queues.general'));
      submit();

      expect(await screen.findByTestId('queue-form-csat-sampling-rate-error')).toHaveTextContent(
        'admin:queues.validation.csatSamplingRateRange',
      );
      expect(screen.getByTestId('queue-form-csat-sampling-rate')).toHaveAttribute('max', '100');
      expect(onSubmit).not.toHaveBeenCalled();
    },
  );

  it.each(['0', '100'])('QueueForm_ShouldSubmit_WhenTheRateIs %s', async (value) => {
    renderForm({ csat: FIXTURE_CSAT });
    await openCsatTab();
    setRate(value);
    submit();

    expect(await submittedCsat()).toEqual({ ...FIXTURE_CSAT, samplingRatePercent: Number(value) });
  });

  it('QueueForm_ShouldOfferNoTemplateControl_WhenTheRateAndChannelChange', async () => {
    renderForm({ csat: FIXTURE_CSAT });
    await openCsatTab();

    expect(document.querySelector('[data-testid*="template" i]')).toBeNull();
    expect(screen.queryByText(/template/i)).toBeNull();

    setRate('30');
    await chooseChannel('sms');
    submit();

    expect(await submittedCsat()).toEqual({
      enabled: true,
      preferredChannel: 'sms',
      samplingRatePercent: 30,
    });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('QueueForm_ShouldOmitCsat_WhenAQueueWithNoConfigIsSavedUntouched', async () => {
    renderForm({ csat: JSON.parse(fixture.queueDtoWithoutCsat).csat as null });
    await openCsatTab();
    expectCsatShows({ enabled: false, channel: 'auto', rate: '100' });

    submit();

    expect(await submittedCsat()).toBeUndefined();
  });

  it('QueueForm_ShouldSendTheStoredCsatBack_WhenAQueueWithAConfigIsSavedUntouched', async () => {
    renderForm({ csat: FIXTURE_CSAT });

    submit();

    expect(await submittedCsat()).toEqual(FIXTURE_CSAT);
  });

  it('QueueForm_ShouldNotEchoATemplateId_WhenAnOlderPlatformReturnsOne', async () => {
    const olderPlatformCsat = {
      ...FIXTURE_CSAT,
      promptTemplateId: '7b1e4c2a9f3d4e8b8a6c5d4e3f2a1b0c',
    } as QueueCsatConfig;
    renderForm({ csat: olderPlatformCsat });

    submit();

    const sent = await submittedCsat();
    expect(sent).toEqual(FIXTURE_CSAT);
    expect(Object.keys(sent as object)).toEqual([
      'enabled',
      'preferredChannel',
      'samplingRatePercent',
    ]);
  });

  it('QueueForm_ShouldOmitCsatOnCreate_WhenTheDefaultsAreUntouched', async () => {
    renderForm({ mode: 'create' });
    submit();

    expect(await submittedCsat()).toBeUndefined();
  });

  it('QueueForm_ShouldSendTheDefaultsOnCreate_WhenTheAdminTurnsCsatOn', async () => {
    renderForm({ mode: 'create' });
    await openCsatTab();
    fireEvent.click(screen.getByTestId('queue-form-csat-enabled'));
    submit();

    expect(await submittedCsat()).toEqual({
      enabled: true,
      preferredChannel: null,
      samplingRatePercent: 100,
    });
  });

  it.each(CHANNELS)(
    'QueueForm_ShouldShowTheHelpTextAndLeaveTheBodyAsChosen_WhenTheChannelIs %s',
    async (channel) => {
      const stored: QueueCsatConfig = {
        ...FIXTURE_CSAT,
        preferredChannel: channel === 'email' ? 'voice' : 'email',
      };
      renderForm({ csat: stored });
      await openCsatTab();
      await chooseChannel(channel);

      const help = screen.getByTestId('queue-form-csat-preferred-channel-help');
      expect(help).toBeVisible();
      expect(help).toHaveTextContent('admin:queues.csat.preferredChannelHelp');
      expect(screen.getByTestId('queue-form-csat-preferred-channel')).toHaveAttribute(
        'aria-describedby',
        help.id,
      );
      // The help sits under the preferred-channel control, before the sampling rate.
      expect(
        screen.getByTestId('queue-form-csat-preferred-channel').compareDocumentPosition(help) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        help.compareDocumentPosition(screen.getByTestId('queue-form-csat-sampling-rate')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      submit();

      expect(await submittedCsat()).toEqual({
        ...stored,
        preferredChannel: channel === 'auto' ? null : channel,
      });
    },
  );
});

describe('QueueDetailPage edit form CSAT', () => {
  const fetchStub = vi.fn();

  const BASE_QUEUE = {
    id: 'q-support',
    name: 'Support',
    isActive: true,
    maxWaiting: null,
    slaTargets: null,
    overflowRule: null,
    wrapUp: { defaultWrapUpSeconds: 30, forceWrapUp: false },
    requiredSkills: [],
    autoAnswerDefault: false,
    createdAt: '2026-12-01T00:00:00Z',
  } as unknown as QueueDto;

  function renderDetail() {
    return render(
      <MemoryRouter initialEntries={['/admin/queues/q-support']}>
        <Routes>
          <Route path="/admin/queues/:queueId" element={<QueueDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  async function openEdit() {
    fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
    await screen.findByTestId('queue-form-submit');
    await openCsatTab();
  }

  function updateBody(index = 0): Record<string, unknown> {
    return nthCall(queueHooks.updateMutate, index)[0] as Record<string, unknown>;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    queueHooks.queue = undefined;
  });

  it('QueueDetail_ShouldOpenTheEditFormWithDefaultsAndOmitCsat_WhenTheQueueDtoHasNoCsatMember', async () => {
    // An older Platform returns a QueueDto without the member.
    expect('csat' in BASE_QUEUE).toBe(false);
    queueHooks.queue = BASE_QUEUE;
    renderDetail();
    await openEdit();

    expectCsatShows({ enabled: false, channel: 'auto', rate: '100' });
    submit();

    await waitFor(() => expect(queueHooks.updateMutate).toHaveBeenCalledTimes(1));
    expect(updateBody()).not.toHaveProperty('csat');
    expect(updateBody()).toMatchObject({ id: 'q-support', name: 'Support' });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('QueueDetail_ShouldOmitCsat_WhenTheQueueDtoCarriesANullCsatAndIsSavedUntouched', async () => {
    queueHooks.queue = { ...BASE_QUEUE, ...JSON.parse(fixture.queueDtoWithoutCsat) } as QueueDto;
    renderDetail();
    await openEdit();

    expectCsatShows({ enabled: false, channel: 'auto', rate: '100' });
    submit();

    await waitFor(() => expect(queueHooks.updateMutate).toHaveBeenCalledTimes(1));
    expect(updateBody()).not.toHaveProperty('csat');
  });

  it('QueueDetail_ShouldSendTheFixtureCsatAndShowItOnReopen_WhenTheAdminTurnsCsatOn', async () => {
    queueHooks.queue = { ...BASE_QUEUE, csat: null } as QueueDto;
    const view = renderDetail();
    await openEdit();

    fireEvent.click(screen.getByTestId('queue-form-csat-enabled'));
    await chooseChannel('email');
    setRate('30');
    submit();

    await waitFor(() => expect(queueHooks.updateMutate).toHaveBeenCalledTimes(1));
    const sent = updateBody()['csat'] as QueueCsatConfig;
    expect(sent).toEqual(FIXTURE_CSAT);

    // The server stores it and the queue reloads with it.
    queueHooks.queue = { ...BASE_QUEUE, csat: sent } as QueueDto;
    view.unmount();
    renderDetail();
    await act(async () => {
      await openEdit();
    });

    expectCsatShows({ enabled: true, channel: 'email', rate: '30' });
  });
});

describe('QueuesPage create form CSAT', () => {
  function renderPage() {
    render(
      <MemoryRouter initialEntries={['/admin/queues']}>
        <QueuesPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTestId('queues-create-btn'));
  }

  function createBody(): Record<string, unknown> {
    return nthCall(queueHooks.createMutate)[0] as Record<string, unknown>;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('QueuesPage_ShouldCreateWithoutCsat_WhenTheCsatTabIsUntouched', async () => {
    renderPage();
    fireEvent.change(await screen.findByTestId('queue-form-name'), { target: { value: 'Sales' } });
    submit();

    await waitFor(() => expect(queueHooks.createMutate).toHaveBeenCalledTimes(1));
    expect(createBody()).not.toHaveProperty('csat');
  });

  it('QueuesPage_ShouldCreateWithTheFixtureCsat_WhenTheAdminTurnsCsatOnWithEmailAt30', async () => {
    renderPage();
    fireEvent.change(await screen.findByTestId('queue-form-name'), { target: { value: 'Sales' } });
    await openCsatTab();
    fireEvent.click(screen.getByTestId('queue-form-csat-enabled'));
    await chooseChannel('email');
    setRate('30');
    submit();

    await waitFor(() => expect(queueHooks.createMutate).toHaveBeenCalledTimes(1));
    expect(createBody()['csat']).toEqual(FIXTURE_CSAT);
  });
});
