/**
 * Deterministic question → topic allocation.
 *
 * The generation prompt used to hand the LLM every global question count and
 * every per-topic mark budget at once and ask it to satisfy both. That is a
 * bin-packing problem, small instruction-tuned models are bad at it, and the
 * effort it spends on arithmetic comes at the cost of engaging with the source
 * text. Solving it here leaves the model one job: write a question about the
 * passage it was given.
 *
 * Fixing the plan up front also lets generation run in small batches, so each
 * topic gets a meaningful share of the prompt's evidence budget.
 */

const TYPE_ORDER = ['MCQ', 'FillInTheBlanks', 'ShortAnswer', 'MediumAnswer', 'LongAnswer'];
const DIFFICULTY_CYCLE = ['Easy', 'Medium', 'Hard'];

/** Keep each LLM call small so its evidence stays focused and it stays accurate. */
const MAX_QUESTIONS_PER_BATCH = 5;
const MAX_TOPICS_PER_BATCH = 2;

const typeRank = (type) => {
  const idx = TYPE_ORDER.indexOf(type);
  return idx === -1 ? TYPE_ORDER.length : idx;
};

/** Expand the blueprint's per-type counts into one entry per question. */
const expandSlots = (questionTypes = {}) => {
  const slots = [];
  Object.entries(questionTypes).forEach(([type, cfg]) => {
    const count = Number(cfg?.count) || 0;
    const marks = Number(cfg?.marks) || 1;
    for (let i = 0; i < count; i++) slots.push({ type, marks });
  });
  // Decreasing marks — best-fit decreasing packs exact budgets far more often.
  return slots.sort((a, b) => b.marks - a.marks || typeRank(a.type) - typeRank(b.type));
};

const resolveDifficulty = (topicDifficulty, slotIndex, marks = 1) => {
  if (DIFFICULTY_CYCLE.includes(topicDifficulty)) return topicDifficulty;
  const m = Number(marks) || 1;
  if (m >= 5) return 'Hard';
  if (m >= 3) return slotIndex % 2 === 0 ? 'Hard' : 'Medium';
  if (m >= 2) return 'Medium';
  return slotIndex % 3 === 2 ? 'Hard' : slotIndex % 2 === 0 ? 'Medium' : 'Easy';
};

/**
 * Assign every question to a topic, respecting each topic's allocated marks
 * where the numbers allow it.
 *
 * @param {object} examInfo  { questionTypes }
 * @param {Array}  topics    [{ topicName, marks, difficulty, description, keywords }]
 * @returns {{ assignments: Array, warnings: string[], totalQuestions: number }}
 */
const buildQuestionPlan = (examInfo, topics = []) => {
  const { validateGenerationConfig } = require('./questionValidation');
  validateGenerationConfig(examInfo, topics);
  const slots = expandSlots(examInfo.questionTypes);
  const remaining = topics.map((topic) => topic.marks);
  const assignments = topics.map((topic) => ({ topic, questions: [] }));
  const failed = new Set();
  let explored = 0;

  const place = (index) => {
    if (index === slots.length) return remaining.every((marks) => marks === 0);
    const state = `${index}:${remaining.join(',')}`;
    if (failed.has(state)) return false;
    if (++explored > 100_000) {
      throw Object.assign(new Error('Topic allocation is too complex to verify. Reduce the number of questions or simplify the mark budgets.'), { statusCode: 422 });
    }
    const slot = slots[index];
    const candidates = remaining.map((marks, topicIndex) => ({ marks, topicIndex }))
      .filter((candidate) => candidate.marks >= slot.marks)
      .sort((a, b) => a.marks - b.marks);
    const triedBalances = new Set();
    for (const { marks, topicIndex } of candidates) {
      if (triedBalances.has(marks)) continue;
      triedBalances.add(marks);
      remaining[topicIndex] -= slot.marks;
      assignments[topicIndex].questions.push(slot);
      if (place(index + 1)) return true;
      assignments[topicIndex].questions.pop();
      remaining[topicIndex] += slot.marks;
    }
    failed.add(state);
    return false;
  };
  if (!place(0)) {
    throw Object.assign(new Error('The requested question marks cannot fit the topic budgets exactly. Adjust topic allocations or question counts.'), { statusCode: 422 });
  }

  return {
    assignments: assignments.map((entry) => ({
      topic: entry.topic,
      questions: entry.questions
        .sort((a, b) => typeRank(a.type) - typeRank(b.type) || a.marks - b.marks)
        .map((slot, index) => ({
          type: slot.type,
          marks: slot.marks,
          difficulty: resolveDifficulty(entry.topic.difficulty, index, slot.marks),
        })),
    })),
    warnings: [],
    totalQuestions: slots.length,
  };
};

const assertCompletePaper = (plan, collected) => {
  if (collected.length !== plan.totalQuestions || collected.some((item) => !item.question?.questionText)) {
    throw Object.assign(new Error('The question provider returned an incomplete paper. No questions were saved; please retry generation.'), { statusCode: 502 });
  }
};
/**
 * Group the plan into LLM calls. Each batch stays small in both questions and
 * topics so every topic's excerpts get real room in the prompt.
 *
 * @returns {Array<Array<{topic: object, questions: Array}>>}
 */
const batchPlan = (assignments) => {
  const batches = [];
  let current = [];
  let currentCount = 0;

  const flush = () => {
    if (current.length) batches.push(current);
    current = [];
    currentCount = 0;
  };

  for (const assignment of assignments) {
    let pending = assignment.questions;

    while (pending.length) {
      const room = MAX_QUESTIONS_PER_BATCH - currentCount;

      if (room <= 0 || current.length >= MAX_TOPICS_PER_BATCH) {
        flush();
        continue;
      }

      const take = pending.slice(0, room);
      current.push({ topic: assignment.topic, questions: take });
      currentCount += take.length;
      pending = pending.slice(room);

      if (currentCount >= MAX_QUESTIONS_PER_BATCH) flush();
    }
  }

  flush();
  return batches;
};

module.exports = {
  buildQuestionPlan,
  assertCompletePaper,
  batchPlan,
  TYPE_ORDER,
  typeRank,
  MAX_QUESTIONS_PER_BATCH,
};
