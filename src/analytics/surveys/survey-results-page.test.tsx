/**
 * The Survey Results page reads the average score Platform serves (change
 * survey-average-card-reads-the-served-field). Real hooks and `customFetch`, msw answering with the
 * bodies captured from a running Platform image (tests/fixtures/contracts/survey-score-summary.v1.json),
 * never a hand-typed shape.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { server } from '@/test/msw-server';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import SurveyResultsPage from './survey-results-page';

interface CapturedSummary {
  totalResponses: number;
  averageScore: number;
}

const fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'tests/fixtures/contracts/survey-score-summary.v1.json'), 'utf-8'),
) as { scored: CapturedSummary; empty: CapturedSummary };

const SURVEY_ID = 'survey-1';
let summaryBody: CapturedSummary;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

beforeEach(() => {
  server.use(
    http.get('/api/v1/admin/surveys', () =>
      HttpResponse.json([
        { id: SURVEY_ID, name: 'Post-call CSAT', type: 'Csat', isActive: true, questions: [] },
      ]),
    ),
    http.get(`/api/v1/analytics/surveys/${SURVEY_ID}/summary`, () => HttpResponse.json(summaryBody)),
    http.get(`/api/v1/analytics/surveys/${SURVEY_ID}/responses`, () => HttpResponse.json([])),
  );
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
});

async function renderAndSelectSurvey() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SurveyResultsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('combobox'));
  const option = await screen.findByRole('option', { name: 'Post-call CSAT' });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
  return screen.findByTestId('survey-avg-score-value');
}

describe('SurveyResultsPage average score card', () => {
  it('SurveyResultsPage_ShouldShowTheServedAverageScore_WhenTheSurveyHasResponses', async () => {
    summaryBody = fixture.scored;

    const value = await renderAndSelectSurvey();

    expect(fixture.scored.totalResponses).toBeGreaterThan(0);
    expect(value).toHaveTextContent(fixture.scored.averageScore.toFixed(1));
  });

  it('SurveyResultsPage_ShouldShowThePlaceholder_WhenTheSurveyHasNoResponses', async () => {
    summaryBody = fixture.empty;

    const value = await renderAndSelectSurvey();

    expect(fixture.empty).toMatchObject({ totalResponses: 0, averageScore: 0 });
    expect(value).toHaveTextContent('—');
  });
});
