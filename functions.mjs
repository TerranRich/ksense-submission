/**
 * Pure data-parsing and risk-scoring functions for the DemoMed assessment.
 * These functions handle numeric conversion, blood pressure parsing, and
 * scoring for blood pressure, temperature, and age, as well as analyzing
 * patient records to categorize them into high-risk, fever, and data-quality
 * lists.
 */

// Convert a number or numeric string to a finite number; otherwise return null.
export function parseNumeric(value) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }

  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parse blood pressure represented as "120/80" or as an object such as
 * { systolic: 120, diastolic: 80 }. Returns null for invalid/incomplete data.
 */
export function parseBloodPressure(value) {
  let systolicValue;
  let diastolicValue;

  if (typeof value === 'string') {
    const match = value.trim().match(
      /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*\/\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/
    );

    if (!match) {
      return null;
    }

    [, systolicValue, diastolicValue] = match;
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    systolicValue = value.systolic ?? value.sys;
    diastolicValue = value.diastolic ?? value.dia;
  } else {
    return null;
  }

  const systolic = parseNumeric(systolicValue);
  const diastolic = parseNumeric(diastolicValue);

  if (systolic === null || diastolic === null) {
    return null;
  }

  return { systolic, diastolic };
}

// Score BP using the highest applicable category when readings differ.
export function scoreBloodPressure(value) {
  const bp = value && typeof value === 'object' && 'systolic' in value && 'diastolic' in value
    ? value
    : parseBloodPressure(value);

  if (!bp) return 0;

  const { systolic, diastolic } = bp;

  // Stage 2 takes precedence over every lower category.
  if (systolic >= 140 || diastolic >= 90) return 3;

  // Stage 1 applies when either reading reaches its Stage 1 range.
  if ((systolic >= 130 && systolic < 140) || (diastolic >= 80 && diastolic < 90)) {
    return 2;
  }

  // Elevated requires BOTH the systolic range and diastolic below 80.
  if (systolic >= 120 && systolic < 130 && diastolic < 80) return 1;

  return 0;
}

// Score temperature in Fahrenheit. Invalid or missing values score zero.
export function scoreTemperature(value) {
  const temperature = parseNumeric(value);
  if (temperature === null) return 0;

  if (temperature >= 101.0) return 2;
  if (temperature >= 99.6 && temperature < 101.0) return 1;
  return 0;
}

// Score age in years. Invalid or missing values score zero.
export function scoreAge(value) {
  const age = parseNumeric(value);
  if (age === null) return 0;

  if (age < 40) return 0;
  if (age <= 65) return 1;
  return 2;
}

/**
 * Analyze an array of patient records and produce the three submission lists.
 * A patient is a data-quality issue if ANY of BP, temperature, or age is
 * invalid.
 */
export function analyzePatients(patients) {
  if (!Array.isArray(patients)) {
    throw new TypeError('analyzePatients expects an array of patient records.');
  }

  const highRisk = new Set();
  const fever = new Set();
  const dataQuality = new Set();
  const details = [];
  const warnings = [];

  for (const patient of patients) {
    if (!patient || typeof patient !== 'object' || Array.isArray(patient)) {
      warnings.push('Skipped a patient record that was not an object.');
      continue;
    }

    const rawId = patient.patient_id ?? patient.id;
    const patientId = rawId === null || rawId === undefined ? '' : String(rawId).trim();

    if (!patientId) {
      warnings.push('Skipped a patient record with no patient_id (or id); it cannot be submitted.');
      continue;
    }

    const bp = parseBloodPressure(patient.blood_pressure);
    const temperature = parseNumeric(patient.temperature);
    const age = parseNumeric(patient.age);

    const invalidFields = [];
    if (bp === null) invalidFields.push('blood_pressure');
    if (temperature === null) invalidFields.push('temperature');
    if (age === null) invalidFields.push('age');

    const bloodPressureScore = scoreBloodPressure(bp);
    const temperatureScore = scoreTemperature(temperature);
    const ageScore = scoreAge(age);
    const totalScore = bloodPressureScore + temperatureScore + ageScore;

    if (totalScore >= 4) highRisk.add(patientId);
    if (temperature !== null && temperature >= 99.6) fever.add(patientId);
    if (invalidFields.length > 0) dataQuality.add(patientId);

    details.push({
      patient_id: patientId,
      blood_pressure_score: bloodPressureScore,
      temperature_score: temperatureScore,
      age_score: ageScore,
      total_score: totalScore,
      invalid_fields: invalidFields
    });
  }

  const sortIds = (set) => [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  return {
    high_risk_patients: sortIds(highRisk),
    fever_patients: sortIds(fever),
    data_quality_issues: sortIds(dataQuality),
    details,
    warnings
  };
}
