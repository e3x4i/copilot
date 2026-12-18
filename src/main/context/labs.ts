import { Bm25Index, type Chunk } from './retrieval'

const lab = /(?:лаборатор[а-яіїєґё]*(?:\s+(?:робот|работ)[а-яіїєґё]*)?|лаб(?:а|и|у|і|ы)?\.?|л\.?\s*[рб]\.?|lab(?:oratory)?(?:\s+(?:work|report))?)/.source
const number = String.raw`[\s_.:#№-]*(?:no\.?\s*)?0*([1-9]\d{0,2})(?!\d)`
const prefix = /(?:(?:чернетка|черновик|draft)\s+)?/.source
const title = new RegExp('^\\s*(?:#+\\s*)?(?:\\d+[.)]\\s*)?' + prefix + lab + number, 'iu')
const mention = new RegExp('(?<!\\p{L})' + lab + number, 'iu')
const ordinal = new RegExp(/(перш|перв|друг|втор|трет|first|second|third)[а-яіїєґё]*\s+/.source + lab, 'iu')
function labOf(text: string) {
  const word = text.toLowerCase().match(ordinal)?.[1]
  return text.match(mention)?.[1] ?? (word ? /^(перш|перв|first)/.test(word) ? '1' : /^(друг|втор|second)/.test(word) ? '2' : '3' : undefined)
}

type Pair = { draft: Chunk[]; report: Chunk[] }
export type Comparison = { status: 'ready' | 'ambiguous' | 'missing'; lab?: string; chunks: Chunk[] }

// Stored chunks are ordered by document and position. A heading can be a section
// label or a line inside a chunk. Page changes do not end a lab.
export class LabIndex {
  private pairs = new Map<string, Pair>()
  constructor(chunks: Chunk[]) {
    let doc = '', current = '', section = ''
    for (const c of chunks) {
      if (c.kind !== 'draft' && c.kind !== 'report') continue
      const kind = c.kind
      if (doc !== c.documentId) {
        doc = c.documentId
        current = labOf(c.docName) ?? c.docName.match(/(?:чернетк[аи]|черновик|draft|звіт|report)[\s_№.-]*(\d{1,3})(?!\d)/iu)?.[1] ?? ''
        section = ''
      }
      if (section !== c.section) {
        section = c.section
        current = section.match(title)?.[1] ?? current
      }
      let lines: string[] = []
      const flush = () => {
        const text = lines.join('\n').trim()
        lines = []
        if (!current || !text) return
        const pair = this.pairs.get(current) ?? { draft: [], report: [] }
        pair[kind].push({ ...c, text, section: 'Lab ' + current + (title.test(section) ? '' : ' · ' + section) })
        this.pairs.set(current, pair)
      }
      for (const line of c.text.split('\n')) {
        const n = line.match(title)?.[1]
        if (n) { flush(); current = n }
        lines.push(line)
      }
      flush()
    }
  }

  compare(question: string): Comparison | undefined {
    if (!/чернет|чернов|чорнов|draft|rough copy/iu.test(question) &&
        !(/порівн|відрізн|розбіж|різниц|сравн|отлич|расхожд|compare|differ/iu.test(question) && /звіт|отч[её]т|report/iu.test(question))) return
    const choices = [...this.pairs].filter(([, p]) => p.draft.length && p.report.length)
    const n = labOf(question) ?? question.match(/(?:чернетк[аиу]|черновик|draft|звіт|report)\s*#?\s*(\d{1,3})(?!\d)/iu)?.[1] ?? question.match(/№\s*(\d{1,3})/u)?.[1] ?? (choices.length === 1 ? choices[0][0] : undefined)
    const pair = n && this.pairs.get(n)
    if (!pair || !pair.draft.length || !pair.report.length)
      return { status: !n && choices.length > 1 ? 'ambiguous' : 'missing', lab: n, chunks: [] }
    const chunks: Chunk[] = []
    for (const side of [pair.draft, pair.report]) {
      if (new Set(side.map(c => c.documentId)).size !== 1) return { status: 'ambiguous', lab: n, chunks: [] }
      // Reserve space for each side, even on short answers.
      const ranked = new Bm25Index(side).search(question, 12).map(r => r.chunk)
      const order = [...new Set([...ranked, ...side])]
      let remaining = 6000
      for (const c of order) {
        const cost = c.text.length + c.section.length + c.docName.length + 12
        if (cost > remaining) continue
        chunks.push(c)
        remaining -= cost
      }
    }
    if (!chunks.some(c => c.kind === 'draft') || !chunks.some(c => c.kind === 'report'))
      return { status: 'missing', lab: n, chunks: [] }
    return { status: 'ready', lab: n, chunks }
  }
}
