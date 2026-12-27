import { describe, expect, it } from 'vitest'
import { csvEscape, toCsv, yuanText } from './csv'

describe('csv 导出工具', () => {
  it('csvEscape 处理逗号、引号、换行和公式注入前缀', () => {
    expect(csvEscape('普通')).toBe('普通')
    expect(csvEscape('a,b')).toBe('"a,b"')
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""')
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"')
    expect(csvEscape('=1+1')).toBe("'=1+1")
    expect(csvEscape('+SUM(A1)')).toBe("'+SUM(A1)")
    expect(csvEscape(null)).toBe('')
    expect(csvEscape(123)).toBe('123')
  })

  it('toCsv 输出带 BOM 的 CRLF 文本', () => {
    const content = toCsv(['名称', '金额'], [['测试,一', '12.30'], ['=bad', 5]])
    expect(content.startsWith(String.fromCharCode(0xfeff))).toBe(true)
    expect(content.endsWith('\r\n')).toBe(true)
    expect(content).toBe(
      `${String.fromCharCode(0xfeff)}名称,金额\r\n"测试,一",12.30\r\n'=bad,5\r\n`
    )
  })

  it('yuanText 保留两位小数', () => {
    expect(yuanText(1230)).toBe('12.30')
    expect(yuanText(0)).toBe('0.00')
    expect(yuanText(1)).toBe('0.01')
  })
})
