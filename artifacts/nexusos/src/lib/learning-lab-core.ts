import {
  trainFractionalRateClassifier, evaluateFractionalClassifier,
} from "@shared/wls-fractional-learning";
import {
  trainScaledFractionalClassifier, evaluateScaledFractionalClassifier,
} from "@shared/wls-feature-scaling";
import { executePythonWavelength } from "@shared/wavelength-python-vm";

export interface LabInput {
  trainingText: string;
  evaluationText: string;
  epochs: number;
  learningRate: string;
  scaled: boolean;
}

export const DEFAULT_LAB_INPUT: LabInput = {
  trainingText: JSON.stringify([
    { x1: "-0.500", x2: "-0.500", label: 0 },
    { x1: "-0.500", x2: "0.500", label: 0 },
    { x1: "0.500", x2: "-0.500", label: 0 },
    { x1: "0.500", x2: "0.500", label: 1 },
  ], null, 2),
  evaluationText: JSON.stringify([
    { x1: "0.500", x2: "0.500", label: 1 },
    { x1: "-0.500", x2: "-0.500", label: 0 },
  ], null, 2),
  epochs: 3, learningRate: "1.000", scaled: false,
};

export interface LabResult {
  model: { w1: string; w2: string; bias: string };
  scaler: null | { maxAbsX1: string; maxAbsX2: string };
  initialMistakes: number;
  finalMistakes: number;
  mistakesByEpoch: readonly number[];
  predictions: readonly number[];
  scores: readonly string[];
  evaluationMistakes: number;
  parameterUpdates: readonly { w1: number; w2: number; bias: number }[];
  sources: { label: string; source: string; cycles: number }[];
}

function parseData(text: string, max: number, label: string) {
  if (typeof text !== "string" || text.length > 12_000) throw new Error(`${label}: maximum 12,000 characters.`);
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error(`${label}: enter a valid JSON array.`); }
  if (!Array.isArray(data) || data.length < 1 || data.length > max) {
    throw new Error(`${label}: use 1–${max} samples.`);
  }
  return data;
}

/** Pure local adapter; the retained packages perform validation and all numerical execution. */
export function runLab(input: LabInput): LabResult {
  if (!Number.isInteger(input.epochs) || input.epochs < 1 || input.epochs > 3) throw new Error("Epochs must be 1–3.");
  if (typeof input.scaled !== "boolean") throw new Error("Select an explicit scaling mode.");
  const trainingData = parseData(input.trainingText, 4, "Training data");
  const evaluationData = parseData(input.evaluationText, 16, "Evaluation data");
  const scaledTraining = input.scaled
    ? trainScaledFractionalClassifier(trainingData, input.learningRate, input.epochs) : null;
  const training = scaledTraining?.training ??
    trainFractionalRateClassifier(trainingData, input.learningRate, input.epochs);
  const scaledEvaluation = scaledTraining
    ? evaluateScaledFractionalClassifier(scaledTraining.scaling.model, training.model, evaluationData) : null;
  const evaluation = scaledEvaluation?.evaluation ??
    evaluateFractionalClassifier(training.model, evaluationData);
  return {
    model: training.model,
    scaler: scaledTraining?.scaling.model ?? null,
    initialMistakes: training.initialMistakes,
    finalMistakes: training.finalMistakes,
    mistakesByEpoch: training.mistakesByEpoch,
    parameterUpdates: training.parameterUpdates,
    predictions: evaluation.predictions,
    scores: evaluation.scores,
    evaluationMistakes: evaluation.mistakes,
    sources: [
      ...(scaledTraining ? [{ label: "Fit training scales", source: scaledTraining.scaling.source, cycles: scaledTraining.scaling.cycles }] : []),
      { label: "Train classifier", source: training.source, cycles: training.cycles },
      ...(scaledEvaluation ? [{ label: "Transform evaluation data", source: scaledEvaluation.scaling.source, cycles: scaledEvaluation.scaling.cycles }] : []),
      { label: "Evaluate classifier", source: evaluation.source, cycles: evaluation.cycles },
    ],
  };
}

export function runLabSource(source: string) {
  if (typeof source !== "string" || !source.trim() || source.length > 65_536) throw new Error("Enter WLS source, up to 65,536 characters.");
  const result = executePythonWavelength(source);
  return { output: result.output, cycles: result.cycles };
}
