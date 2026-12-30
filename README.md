# DemoMed Healthcare API Assessment

This is a Node.js implementation that retrieves all patient pages, calculates risk scores, builds the three required alert lists, and submits them to the assessment API.

## Setup

```bash
npm install
```

## Run Tests

```bash
npm test
```

The tests cover the scoring boundaries, mixed blood-pressure stages, malformed and missing values, and construction of the alert arrays.

## Run Without Submitting

```bash
npm start
```

This retrieves the patients, computes the results, and prints the exact JSON payload. It does not make a POST request.

Review the three arrays before submitting.

## Submit

```bash
npm run submit
```

This sends the calculated JSON to `POST /api/submit-assessment`.

## Scoring and Data Handling

- Blood pressure is scored using the highest applicable stage if systolic and diastolic readings differ.
- Invalid or missing BP, temperature, and age values contribute zero points.
- A patient is added to `data_quality_issues` when any one of those three inputs is invalid or missing.
- A patient is added to `fever_patients` only when temperature is valid and at least 99.6°F.
- The patient lists are deduplicated by patient ID and sorted for reproducible output.
- The pagination code requests up to 20 records per page, follows pagination metadata when present, and has a repeated-page guard.

## Retry Behavior

GET requests retry HTTP 429 and common transient server errors (500, 502, 503, 504), as well as transient network failures, with exponential backoff and support for `Retry-After`.

The submission POST retries HTTP 429 responses only. It does not blindly retry a network failure or a 5xx response because a non-idempotent POST may already have been processed; blindly repeating it could consume another assessment attempt.

## How I Verified This

- Ran the automated tests with `npm test`.
- Checked the lower and upper boundaries for each BP category, including systolic and diastolic readings that fall into different categories.
- Checked temperature values at 99.5°F, 99.6°F, 100.9°F, and 101.0°F.
- Checked age values at 39, 40, 65, and 66.
- Checked the malformed examples `150/`, `/90`, `INVALID`, `N/A`, `TEMP_ERROR`, `invalid`, `fifty-three`, and `unknown`, along with null, undefined, and empty values.
- Ran the default dry-run path to inspect the generated payload before making a submission.
- The live assessment endpoint was not called as part of the automated tests. Before submitting, run `npm start`, inspect the arrays, and then run `npm run submit`.

## AI Usage

OpenAI ChatGPT was used to help draft the API client, scoring functions, tests, and README. The implementation was then structured so the scoring logic is isolated from network code and can be tested locally. The key point verified independently in the tests is that mixed BP readings use the higher risk stage; for example, `125/90` receives the Stage 2 score rather than the lower systolic-based score.

One thing the AI got wrong was the implementation of the API key in the `.env` file, which I had to correct myself.
