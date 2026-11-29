import type { Cheerio, CheerioAPI } from 'cheerio'
import type { AnyNode } from 'domhandler'
import type { ExtractedTable } from './schemas'
import { normalizeWhitespace } from './textUtils'

type GridCell = {
  text: string
  occupied: boolean
}

/**
 * Expand HTML rowspan/colspan into a rectangular string matrix so fare-class
 * and route distinctions are preserved in downstream text.
 */
export function expandHtmlTable(
  $: CheerioAPI,
  table: Cheerio<AnyNode>,
): string[][] {
  const matrix: GridCell[][] = []
  let rowIndex = 0

  table.find('tr').each((_, rowEl) => {
    if (!matrix[rowIndex]) {
      matrix[rowIndex] = []
    }

    let columnIndex = 0
    $(rowEl)
      .children('th, td')
      .each((__, cellEl) => {
        while (matrix[rowIndex]?.[columnIndex]?.occupied) {
          columnIndex += 1
        }

        const rowSpan = Math.max(
          1,
          Number.parseInt($(cellEl).attr('rowspan') ?? '1', 10) || 1,
        )
        const colSpan = Math.max(
          1,
          Number.parseInt($(cellEl).attr('colspan') ?? '1', 10) || 1,
        )
        const text = normalizeWhitespace($(cellEl).text())

        for (let r = 0; r < rowSpan; r += 1) {
          const targetRow = rowIndex + r
          if (!matrix[targetRow]) {
            matrix[targetRow] = []
          }
          for (let c = 0; c < colSpan; c += 1) {
            const targetCol = columnIndex + c
            matrix[targetRow][targetCol] = {
              text,
              occupied: true,
            }
          }
        }

        columnIndex += colSpan
      })

    rowIndex += 1
  })

  const width = matrix.reduce((max, row) => Math.max(max, row.length), 0)
  return matrix.map((row) => {
    const values: string[] = []
    for (let c = 0; c < width; c += 1) {
      values.push(row[c]?.text ?? '')
    }
    return values
  })
}

export function tableMatrixToText(headers: string[], rows: string[][]): string {
  const lines: string[] = []
  if (headers.some((cell) => cell.length > 0)) {
    lines.push(headers.join(' | '))
  }
  for (const row of rows) {
    if (row.some((cell) => cell.length > 0)) {
      lines.push(row.join(' | '))
    }
  }
  return lines.join('\n')
}

/**
 * Extract a single HTML table into a structured representation.
 * Returns null when the table has no meaningful cells.
 */
export function extractTable($: CheerioAPI, tableEl: AnyNode): ExtractedTable | null {
  const table = $(tableEl)
  const matrix = expandHtmlTable($, table)
  if (matrix.length === 0) {
    return null
  }

  const caption = normalizeWhitespace(table.find('caption').first().text())
  const hasHeaderRow =
    table.find('thead tr').length > 0 || table.find('tr').first().find('th').length > 0

  const headers = hasHeaderRow ? (matrix[0] ?? []) : []
  const rows = hasHeaderRow ? matrix.slice(1) : matrix
  const textRepresentation = tableMatrixToText(headers, rows)

  if (normalizeWhitespace(textRepresentation).length === 0) {
    return null
  }

  return {
    caption: caption.length > 0 ? caption : undefined,
    headers,
    rows,
    textRepresentation,
  }
}

export function extractTablesFromRoot(
  $: CheerioAPI,
  rootSelector = 'main',
): ExtractedTable[] {
  const tables: ExtractedTable[] = []
  $(rootSelector)
    .find('table')
    .each((_, tableEl) => {
      const extracted = extractTable($, tableEl)
      if (extracted) {
        tables.push(extracted)
      }
    })
  return tables
}
