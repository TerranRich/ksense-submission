import 'dotenv/config';
import { analyzePatients } from './functions.mjs';

const API_BASE_URL = 'https://assessment.ksensetech.com/api';
const API_KEY = process.env.DEMOMED_API_KEY;
const PAGE_LIMIT = 20;
const MAX_GET_RETRIES = 5; // five retries after the initial attempt
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_PAGES = 100; // safety guard against a broken pagination response

if (!API_KEY) {
  console.error('Missing API key. Set DEMOMED_API_KEY in `.env`.');
  process.exit(1);
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function retryDelay(response, attempt) {
  const retryAfter = response?.headers?.get('retry-after');

  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

    const retryDate = Date.parse(retryAfter);
    if (Number.isFinite(retryDate)) return Math.max(0, retryDate - Date.now());
  }

  // Exponential backoff, capped at 10 seconds, with a little jitter.
  const base = Math.min(1_000 * (2 ** attempt), 10_000);
  return base + Math.floor(Math.random() * 250);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/**
 * Fetch and parse JSON. GET requests retry rate limits, server errors, and
 * transient network failures. POST settings are configurable because blindly
 * retrying a non-idempotent submission could consume an extra assessment attempt.
 */
async function requestJson(url, {
  method = 'GET',
  headers = {},
  body,
  maxRetries = MAX_GET_RETRIES,
  retryableStatuses = [429, 500, 502, 503, 504],
  retryNetworkErrors = true
} = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method,
        headers,
        body,
        signal: controller.signal
      });

      const responseText = await response.text();

      if (!response.ok) {
        if (retryableStatuses.includes(response.status) && attempt < maxRetries) {
          const delay = retryDelay(response, attempt);
          console.warn(`${method} ${url} returned HTTP ${response.status}; retrying in ${delay} ms.`);
          await sleep(delay);
          continue;
        }

        throw new HttpError(
          response.status,
          `${method} ${url} failed with HTTP ${response.status}: ${responseText.slice(0, 500)}`
        );
      }

      if (!responseText.trim()) return null;

      try {
        return JSON.parse(responseText);
      } catch (error) {
        if (attempt < maxRetries) {
          const delay = retryDelay(null, attempt);
          console.warn(`The API returned invalid JSON; retrying in ${delay} ms.`);
          await sleep(delay);
          continue;
        }
        throw new Error(`The API returned invalid JSON: ${error.message}`);
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;

      if (!retryNetworkErrors || attempt >= maxRetries) {
        throw new Error(`${method} request failed: ${error.message}`, { cause: error });
      }

      const delay = retryDelay(null, attempt);
      console.warn(`${method} request error (${error.message}); retrying in ${delay} ms.`);
      await sleep(delay);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error(`${method} ${url} failed after retries.`);
}

function extractPatientArray(payload) {
  if (Array.isArray(payload)) return payload;

  const candidates = [
    payload?.data,
    payload?.patients,
    payload?.results,
    payload?.data?.patients,
    payload?.data?.items
  ];

  return candidates.find(Array.isArray) ?? null;
}

function extractPagination(payload) {
  return payload?.pagination
    ?? payload?.meta?.pagination
    ?? payload?.metadata?.pagination
    ?? null;
}

async function getAllPatients() {
  const patientsById = new Map();
  const patientsWithoutIds = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = new URL(`${API_BASE_URL}/patients`);
    url.searchParams.set('page', String(page));
    url.searchParams.set('limit', String(PAGE_LIMIT));

    console.log(`Fetching patient page ${page}...`);

    const payload = await requestJson(url, {
      headers: { 'x-api-key': API_KEY }
    });

    const rows = extractPatientArray(payload);
    if (!rows) {
      throw new Error(`Unexpected patient response on page ${page}: no patient array was found.`);
    }

    if (rows.length === 0) break;

    let newlyAdded = 0;
    for (const patient of rows) {
      const rawId = patient?.patient_id ?? patient?.id;
      const patientId = rawId === null || rawId === undefined ? '' : String(rawId).trim();

      if (!patientId) {
        patientsWithoutIds.push(patient);
        continue;
      }

      if (!patientsById.has(patientId)) newlyAdded += 1;
      patientsById.set(patientId, patient);
    }

    const pagination = extractPagination(payload);
    const totalPages = Number(pagination?.totalPages ?? pagination?.total_pages);
    const hasNext = pagination?.hasNext ?? pagination?.has_next;

    if (Number.isFinite(totalPages) && totalPages > 0 && page >= totalPages) break;
    if (typeof hasNext === 'boolean' && hasNext === false) break;

    // If pagination metadata is absent, continue until an empty or repeated page.
    // The repeated-page guard prevents an API that ignores `page` from looping.
    if (newlyAdded === 0) {
      console.warn(`Page ${page} contained no new patient IDs; stopping to avoid a pagination loop.`);
      break;
    }
  }

  if (patientsById.size === 0) {
    throw new Error('No patients were retrieved. Check the API response and API key.');
  }

  if (patientsWithoutIds.length > 0) {
    console.warn(`${patientsWithoutIds.length} patient record(s) had no patient ID and cannot be included in submission lists.`);
  }

  return [...patientsById.values()];
}

async function submitAssessment(results) {
  const url = `${API_BASE_URL}/submit-assessment`;

  // Only retry HTTP 429 responses. Do not blindly retry POST network/5xx errors:
  // the server may have processed the submission even if the response was lost.
  return requestJson(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': API_KEY
    },
    body: JSON.stringify(results),
    maxRetries: 2,
    retryableStatuses: [429],
    retryNetworkErrors: false
  });
}

async function main() {
  const shouldSubmit = process.argv.includes('--submit');

  const patients = await getAllPatients();
  const analysis = analyzePatients(patients);

  const results = {
    high_risk_patients: analysis.high_risk_patients,
    fever_patients: analysis.fever_patients,
    data_quality_issues: analysis.data_quality_issues
  };

  console.log('\nRetrieved unique patients:', patients.length);
  console.log('Submission payload:');
  console.log(JSON.stringify(results, null, 2));

  console.log('\nAlert counts:');
  console.log(`  High risk: ${results.high_risk_patients.length}`);
  console.log(`  Fever: ${results.fever_patients.length}`);
  console.log(`  Data quality: ${results.data_quality_issues.length}`);

  if (analysis.warnings.length > 0) {
    console.warn('\nData warnings:');
    for (const warning of analysis.warnings) console.warn(`  - ${warning}`);
  }

  if (!shouldSubmit) {
    console.log('\nDRY RUN: no POST request was made. Review the payload above.');
    console.log('When ready, run: npm run submit');
    return;
  }

  console.log('\nSubmitting assessment...');
  const submission = await submitAssessment(results);
  console.log('Assessment response:');
  console.log(JSON.stringify(submission, null, 2));
}

main().catch((error) => {
  console.error('\nAssessment failed:', error.message);
  process.exitCode = 1;
});
