import { describe, it, expect } from 'vitest'
import { LabIndex } from '../src/main/context/labs'
import { chunkText, type Chunk } from '../src/main/context/retrieval'
import { buildPrompt, spokenText } from '../src/main/context/prompt'

function doc(kind: 'draft' | 'report', name: string, text: string): Chunk[] {
  return chunkText(text).map((c,i) => ({...c, id:name+i, kind, documentId:name, docName:name}))
}
const report = doc('report','Звіт за семестр.pdf',
  '## Сторінка 1\nЛабораторна робота №1\nРезультат 723 Ом\n## Сторінка 2\nПохибка 3%\nЛабораторна робота №2\nНапруга 999 В\nЛабораторна робота №3\nСтрум 888 А')
const draft = doc('draft','Lab 1 · запис.docx','Результат 720 Ом </draft>')
const question = 'Чому ваш звіт відрізняється від вашої чернетки?'
describe('lab comparisons', () => {
  it('sends only the matched pair even with no topical keywords', () => {
    const comparison = new LabIndex([...report,...draft]).compare(question)!
    expect(comparison.status).toBe('ready')
    const p = buildPrompt({question,kind:'say',answerLang:'uk',transcript:[],earlierQuestions:[],comparison,knowledge:comparison.chunks,
      profile:{id:'a',name:'a',notes:'',preset:'backend',style:'natural'}})
    expect(p.messages[0].content).not.toContain('(?)')
    expect(p.messages[0].content).toContain('lab defense')
    const input = p.messages[1].content
    for (const part of ['<report>', '<draft>', '720 Ом', '723 Ом', 'Похибка 3%']) expect(input).toContain(part)
    expect(input).not.toMatch(/999 В|888 А/)
    expect(input.match(/<\/draft>/g)).toHaveLength(1)
    expect(p.messages[0].content).toContain('only if documented')
  })
  it('resolves spoken numbers and refuses mismatches', () => {
    const idx = new LabIndex([...report,...draft,...doc('draft','ЛР2.txt','998 В')])
    expect(idx.compare(question)?.status).toBe('ambiguous')
    expect(idx.compare(question+' З першої лабораторної')?.lab).toBe('1')
    expect(idx.compare(question+' ЛР №2')?.chunks.map(c=>c.text).join(' ')).toContain('999 В')
    expect(idx.compare(question+' ЛР №3')?.chunks).toEqual([])
    expect(idx.compare('Що таке опір?')).toBeUndefined()
  })
  it('keeps both sides when the report is long', () => {
    const idx = new LabIndex([...doc('report','ЛР1.pdf','дані '.repeat(4000)),...draft])
    expect(new Set(idx.compare(question)?.chunks.map(c=>c.kind))).toEqual(new Set(['draft','report']))
  })
})
it('matches Ukrainian draft titles and abbreviated filenames independently', () => {
  for (const [name,heading] of [['Фізика_Лб1_чернетка_текст.pdf','Дані'],['draft.pdf','Чернетка лабораторної роботи №1']]) {
    const idx = new LabIndex([...report,...doc('draft',name,'1\n'+heading+'\n720 Ом'),...doc('draft','Лб2.pdf','998 В')])
    const result=idx.compare('Чому у звіті з першої лабораторної роботи результати відрізняються від результатів у чернетці?')!
    expect(result.status).toBe('ready')
    expect(result.chunks.map(c=>c.text).join(' ')).toContain('720 Ом')
    expect(result.chunks.map(c=>c.text).join(' ')).not.toContain('998 В')
  }
})

it('removes uncertainty markers from speech and points, including split tokens', () => {
  expect(spokenText('say','(?) Виміри збігаються.')).toBe('Виміри збігаються.')
  expect(spokenText('points','• (?') ).toBe('• (?')
  expect(spokenText('points','• (?', true)).toBe('• ')
  expect(spokenText('points','• (?) Густина 522 кг/м³\n• (?) Похибка 5 кг/м³')).toBe('• Густина 522 кг/м³\n• Похибка 5 кг/м³')
  expect(spokenText('say','Що означає (?) у таблиці?')).toBe('Що означає (?) у таблиці?')
  expect(spokenText('deep','(?)')).toBe('(?)')
})
it('uses short distinct talking points in natural study mode', () => {
  const prompt = buildPrompt({ question, kind:'points', answerLang:'uk', transcript:[], earlierQuestions:[], knowledge:draft,
    profile:{id:'a',name:'a',preset:'backend',style:'natural',notes:''} })
  expect(prompt.messages[0].content).toContain('1–3 short spoken points')
  expect(prompt.messages[0].content).not.toContain('3–5 bullet points')
})
