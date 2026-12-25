import { visit, SKIP } from 'unist-util-visit'
import type { Nodes, PhrasingContent, Root } from 'mdast'

// Keep fenced, indented and inline code literal when adapting chat delimiters.
const code = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[ `~]*(?=\n|$)|(?![\s\S]))|^(?: {4}|\t)[^\n]*|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\2(?!`)/gm
const legacyMath = /\\(?:frac|dfrac|tfrac|sqrt|rho|sigma|alpha|beta|gamma|theta|mu|lambda|pi|sum|int|cdot|times|begin|left|right)\b|\\?[_^]\{[^}]+\}/
const trailingCitations = /^(.*?)([ \t]+\[\d+\](?:[ \t]*[,–-]?[ \t]*\[\d+\])*[.!]?)$/

export function normalizeChatMath(markdown: string) {
  function normalize(text: string) {
    const clean = (body: string) => body.trim().replace(/\\_(?=\{)/g, '_')
    const inline = (body: string) => '$' + clean(body).replace(/\s*\n\s*/g, ' ') + '$'
    const display = (body: string) => '$$\n' + clean(body) + '\n$$'
    return text
      .replace(/^[ \t]*(?:\$\$[^\n]*\$\$|\$\$|\\\[[^\n]*\\\]|\[[^\n]*\])[^\n]*$/gm, line => {
        const parts = trailingCitations.exec(line)
        if (!parts) return line
        const [formula, citations] = parts.slice(1)
        if (!/(?:\$\$|\\\]|\])$/.test(formula)) return line
        if (formula.trimStart().startsWith('[') && !legacyMath.test(formula)) return line
        return formula + '\n\n' + citations.trim()
      })
      .replace(/^ {0,3}\\\[\s*([\s\S]*?)\s*\\\][ \t]*$/gm, (_, body: string) => display(body))
      .replace(/^ {0,3}\$\$([^$\n]+)\$\$[ \t]*$/gm, (_, body: string) => display(body))
      .replace(/^ {0,3}\[[ \t]*([^\[\]\n]+?)[ \t]*\][ \t]*$/gm, (original, body: string) =>
        legacyMath.test(body) ? display(body) : original)
      .replace(/\\\(([^\n]+?)\\\)/g, (_, body: string) => inline(body))
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, body: string) => inline(body))
  }
  let offset = 0
  let output = ''
  for (const match of markdown.matchAll(code)) {
    output += normalize(markdown.slice(offset, match.index)) + match[0]
    offset = match.index + match[0].length
  }
  return output + normalize(markdown.slice(offset))
}

export function remarkChatSources(numbers: number[]) {
  const valid = new Set(numbers)
  return (tree: Root) => {
    visit(tree, (node, index, parent) => {
      if (node.type === 'link' || node.type === 'linkReference') return SKIP
      if (node.type !== 'text' || !parent || typeof index !== 'number') return
      const children: PhrasingContent[] = []
      let offset = 0
      for (const match of node.value.matchAll(/\[([1-9][0-9]*)\]/g)) {
        const number = Number(match[1])
        if (!valid.has(number)) continue
        if (match.index > offset) children.push({ type: 'text', value: node.value.slice(offset, match.index) })
        children.push({ type: 'link', url: '#quelle-' + number, children: [{ type: 'text', value: match[0] }] })
        offset = match.index + match[0].length
      }
      if (!children.length) return
      if (offset < node.value.length) children.push({ type: 'text', value: node.value.slice(offset) })
      const siblings: Nodes[] = parent.children
      siblings.splice(index, 1, ...children)
      return [SKIP, index + children.length]
    })
  }
}
