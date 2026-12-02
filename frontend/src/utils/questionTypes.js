/** Map question type values to labels shown to teachers. */
export const TYPE_DISPLAY = {
  MCQ:             'MCQ',
  ShortAnswer:     'Short Answer',
  ShortAns:        'Short Answer',
  MediumAnswer:    'Short Answer',
  LongAnswer:      'Short Answer',
  FillInTheBlanks: 'Fill in the Blanks',
  Short:           'Short Answer',
  Long:            'Short Answer',
};

export const TYPE_STYLE = {
  MCQ:             'bg-purple-500/20 text-purple-300',
  ShortAnswer:     'bg-blue-500/20 text-blue-300',
  ShortAns:        'bg-blue-500/20 text-blue-300',
  MediumAnswer:    'bg-blue-500/20 text-blue-300',
  LongAnswer:      'bg-blue-500/20 text-blue-300',
  FillInTheBlanks: 'bg-slate-500/20 text-slate-300',
  Short:           'bg-blue-500/20 text-blue-300',
  Long:            'bg-blue-500/20 text-blue-300',
};

export function displayType(type) {
  return TYPE_DISPLAY[type] || type || 'Question';
}

export function countByType(questions) {
  const mcq = questions.filter((q) => q.type === 'MCQ').length;
  const fill = questions.filter((q) => q.type === 'FillInTheBlanks').length;
  const short = questions.length - mcq - fill;
  return { mcq, short, fill };
}
