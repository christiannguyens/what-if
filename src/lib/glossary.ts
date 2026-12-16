/**
 * Plain-language definitions for the technical terms the app shows.
 * Used by <Term> (inline hover/focus definitions) and the glossary page.
 */
export interface GlossaryEntry {
  term: string;
  /** One sentence, shown on hover. */
  short: string;
  /** Optional extra detail for the glossary page. */
  more?: string;
}

export const GLOSSARY = {
  percentile: {
    term: "P10, P50, P90 (percentiles)",
    short: "P10 is the value 10% of simulated outcomes fall below; P90 the value 90% fall below. P50 is the median.",
    more: "The P10–P90 range holds the middle 80% of outcomes in the model. It reflects only the uncertainty you entered, not everything that could happen.",
  },
  monteCarlo: {
    term: "Monte Carlo simulation",
    short: "Runs the scoring thousands of times, each time drawing every uncertain input at random from its range, to see how much the result can move.",
    more: "Percentages are shares of simulated trials, not real-world probabilities.",
  },
  trials: { term: "Trials", short: "How many times the simulation re-scores the options with freshly drawn inputs. More trials give steadier percentages." },
  seed: {
    term: "Random seed",
    short: "A number that fixes the random draws, so the same seed and settings always reproduce the same results.",
  },
  triangular: {
    term: "Triangular distribution",
    short: "A range with a pessimistic, a most likely and an optimistic value; values near the most likely one are drawn most often.",
  },
  uniform: { term: "Uniform distribution", short: "Every value between the minimum and maximum is equally likely." },
  normal: {
    term: "Normal distribution",
    short: "A bell curve around a mean; the standard deviation sets its width. Here it is cut off at the variable's limits when it has them.",
  },
  percentiles: {
    term: "Percentile distribution",
    short: "A few given percentiles (P10 means 10% of draws fall below it) joined by straight lines. Used for a model's prediction intervals, so their uneven spread is kept.",
    more: "Beyond the outermost percentiles, the outer slope continues to the variable's limits.",
  },
  rho: {
    term: "Spearman ρ (rank correlation)",
    short: "From −1 to 1: how consistently an input and the result rise (or fall) together across trials. 0 means no consistent link.",
  },
  rho2: {
    term: "ρ² (share of variation)",
    short: "Roughly the share of the result's variation that moves with this input alone. A screening measure, not proof of cause.",
  },
  tornado: {
    term: "Tornado chart",
    short: "Moves one input at a time from its P10 to its P90, with everything else at its median, and shows how far the result swings.",
  },
  weightShare: {
    term: "Share of importance",
    short: "A criterion's weight divided by the total of all weights. Scores use shares, so only the weights' ratios matter.",
  },
  confidence: {
    term: "Rating confidence",
    short: "How sure a rating is. In simulation a rating varies by ±1 (high), ±2 (medium) or ±3 (low) around its value.",
  },
  predictionInterval: {
    term: "80% / 95% prediction interval",
    short: "A range that held the true value about 80% (or 95%) of the time on held-out data, on average across cases, not for every case.",
    more: "Computed from the model's errors on validation data (split-conformal). Individual cases can be easier or harder than average.",
  },
  baseline: {
    term: "Baseline model",
    short: "A deliberately simple predictor (the average, the most common class, or the last value) that a trained model has to beat to be worth using.",
  },
  verdict: {
    term: "Better / inconclusive / worse",
    short: "Compares the model with the baseline on the same test rows; \"inconclusive\" means the 95% bootstrap interval of the difference includes zero.",
  },
  bootstrap: {
    term: "Bootstrap interval",
    short: "Re-scores the test set many times on resampled rows to show how much a metric could move by chance.",
  },
  r2: { term: "R²", short: "Share of the target's variation the model explains on test data: 1 is perfect, 0 is no better than predicting the average." },
  mae: { term: "MAE (mean absolute error)", short: "The average size of a prediction's miss, in the target's units." },
  mape: { term: "MAPE", short: "The average miss as a percentage of the actual value. Undefined when the actual value is 0, so those rows are skipped." },
  logLoss: {
    term: "Log loss",
    short: "Penalizes confident wrong predictions heavily; lower is better. Used to judge classification models because it rewards honest probabilities.",
  },
  syntheticData: {
    term: "Synthetic data",
    short: "Generated, not observed. Metrics on it describe fit to generated data, not accuracy in the real world.",
  },
} satisfies Record<string, GlossaryEntry>;

export type GlossaryKey = keyof typeof GLOSSARY;
