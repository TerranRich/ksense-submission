import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzePatients,
  parseBloodPressure,
  parseNumeric,
  scoreAge,
  scoreBloodPressure,
  scoreTemperature
} from './functions.mjs';

test('blood pressure scoring covers normal and elevated boundaries', () => {
  assert.equal(scoreBloodPressure('119/79'), 0);
  assert.equal(scoreBloodPressure('120/79'), 1);
  assert.equal(scoreBloodPressure('129/79'), 1);
  assert.equal(scoreBloodPressure('119/79'), 0);
});

test('blood pressure scoring covers Stage 1 boundaries', () => {
  assert.equal(scoreBloodPressure('130/79'), 2);
  assert.equal(scoreBloodPressure('139/79'), 2);
  assert.equal(scoreBloodPressure('119/80'), 2);
  assert.equal(scoreBloodPressure('119/89'), 2);
});

test('blood pressure scoring covers Stage 2 boundaries', () => {
  assert.equal(scoreBloodPressure('140/79'), 3);
  assert.equal(scoreBloodPressure('119/90'), 3);
  assert.equal(scoreBloodPressure('180/120'), 3);
});

test('blood pressure uses the higher category when readings differ', () => {
  assert.equal(scoreBloodPressure('125/90'), 3);
  assert.equal(scoreBloodPressure('140/80'), 3);
  assert.equal(scoreBloodPressure('119/85'), 2);
});

test('blood pressure rejects missing and malformed readings', () => {
  for (const value of ['150/', '/90', 'INVALID', 'N/A', '', null, undefined]) {
    assert.equal(parseBloodPressure(value), null);
    assert.equal(scoreBloodPressure(value), 0);
  }
});

test('blood pressure accepts an object representation too', () => {
  assert.deepEqual(parseBloodPressure({ systolic: '130', diastolic: 80 }), {
    systolic: 130,
    diastolic: 80
  });
  assert.equal(scoreBloodPressure({ systolic: 130, diastolic: 80 }), 2);
});

test('temperature scoring covers all stated boundaries', () => {
  assert.equal(scoreTemperature(99.5), 0);
  assert.equal(scoreTemperature(99.6), 1);
  assert.equal(scoreTemperature(100.9), 1);
  assert.equal(scoreTemperature(100.95), 1);
  assert.equal(scoreTemperature(101.0), 2);
});

test('invalid and missing temperatures score zero', () => {
  for (const value of ['TEMP_ERROR', 'invalid', '', null, undefined]) {
    assert.equal(scoreTemperature(value), 0);
  }
});

test('age scoring covers all stated boundaries', () => {
  assert.equal(scoreAge(39), 0);
  assert.equal(scoreAge(40), 1);
  assert.equal(scoreAge(65), 1);
  assert.equal(scoreAge(66), 2);
});

test('invalid and missing ages score zero', () => {
  for (const value of ['fifty-three', 'unknown', '', null, undefined]) {
    assert.equal(scoreAge(value), 0);
  }
});

test('numeric parsing accepts numbers and numeric strings only', () => {
  assert.equal(parseNumeric(42), 42);
  assert.equal(parseNumeric('42'), 42);
  assert.equal(parseNumeric(' 42.5 '), 42.5);
  assert.equal(parseNumeric(''), null);
  assert.equal(parseNumeric('unknown'), null);
  assert.equal(parseNumeric(Number.NaN), null);
});

test('analysis produces all three required alert lists', () => {
  const patients = [
    {
      patient_id: 'DEMO001',
      blood_pressure: '140/90',
      temperature: 101.0,
      age: 66
    },
    {
      patient_id: 'DEMO002',
      blood_pressure: '120/79',
      temperature: 99.6,
      age: 40
    },
    {
      patient_id: 'DEMO003',
      blood_pressure: '150/',
      temperature: 'TEMP_ERROR',
      age: 'unknown'
    },
    {
      patient_id: 'DEMO004',
      blood_pressure: '110/70',
      temperature: 98.6,
      age: 30
    }
  ];

  const result = analyzePatients(patients);

  assert.deepEqual(result.high_risk_patients, ['DEMO001']);
  assert.deepEqual(result.fever_patients, ['DEMO001', 'DEMO002']);
  assert.deepEqual(result.data_quality_issues, ['DEMO003']);
});

test('any invalid input marks the patient as a data-quality issue', () => {
  const result = analyzePatients([
    {
      patient_id: 'BP_BAD',
      blood_pressure: 'INVALID',
      temperature: 98.6,
      age: 30,
    },
    {
      patient_id: 'TEMP_BAD',
      blood_pressure: '120/80',
      temperature: null,
      age: 30,
    },
    {
      patient_id: 'AGE_BAD',
      blood_pressure: '120/80',
      temperature: 98.6,
      age: 'fifty-three',
    },
  ]);

  assert.deepEqual(
    result.data_quality_issues,
    ['AGE_BAD', 'BP_BAD', 'TEMP_BAD']
  );
});
