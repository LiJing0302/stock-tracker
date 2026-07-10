import cors from 'cors'
import express from 'express'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const dataDir = path.join(__dirname, 'data')
const dataFile = path.join(dataDir, 'stocks.json')
const port = Number(process.env.PORT || 3001)
const t3UpdateTime = process.env.T3_UPDATE_TIME || '15:05'
const t5UpdateTime = process.env.T5_UPDATE_TIME || '15:05'

const app = express()
app.use(cors())
app.use(express.json())

const pad = (value) => String(value).padStart(2, '0')
const formatDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const today = () => formatDate(new Date())

async function readRecords() {
  try {
    const content = await fs.readFile(dataFile, 'utf8')
    return JSON.parse(content)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function writeRecords(records) {
  await fs.mkdir(dataDir, { recursive: true })
  await fs.writeFile(dataFile, JSON.stringify(records, null, 2), 'utf8')
}

function normalizeCode(input) {
  const match = String(input || '').trim().match(/\d{6}/)
  if (!match) return null
  const code = match[0]
  if (code.startsWith('6')) return `SH${code}`
  if (code.startsWith('8') || code.startsWith('4')) return `BJ${code}`
  return `SZ${code}`
}

function addTradingDays(dateText, count) {
  const date = new Date(`${dateText}T12:00:00`)
  let added = 0
  while (added < count) {
    date.setDate(date.getDate() + 1)
    const day = date.getDay()
    if (day !== 0 && day !== 6) added += 1
  }
  return formatDate(date)
}

function timeHasArrived(targetDate, targetTime) {
  const currentDate = today()
  if (currentDate > targetDate) return true
  if (currentDate < targetDate) return false
  const [hours, minutes] = targetTime.split(':').map(Number)
  const now = new Date()
  return now.getHours() > hours || (now.getHours() === hours && now.getMinutes() >= minutes)
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'stock-tracker/1.0' } })
  if (!response.ok) throw new Error(`行情接口返回 ${response.status}`)
  return response.json()
}

function toTencentSymbol(symbol) {
  return `${symbol.slice(0, 2).toLowerCase()}${symbol.slice(2)}`
}

async function fetchTencentHistory(symbol) {
  const tencentSymbol = toTencentSymbol(symbol)
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${tencentSymbol},day,,,1000,`
  const payload = await fetchJson(url)
  const stock = payload?.data?.[tencentSymbol]
  const lines = stock?.day
  if (!Array.isArray(lines)) throw new Error('行情接口没有返回日线数据')
  return { tencentSymbol, stock, lines }
}

async function fetchQuote(symbol, dateText) {
  try {
    const { tencentSymbol, stock, lines } = await fetchTencentHistory(symbol)
    const line = lines.find(([lineDate]) => lineDate === dateText)
    if (!line) throw new Error('该交易日暂无日线数据')
    return {
      name: stock?.qt?.[tencentSymbol]?.[1] || symbol.slice(2),
      open: Number(line[1]),
      close: Number(line[2]),
      source: 'tencent',
    }
  } catch (error) {
    console.warn(`[quote] ${symbol} ${dateText}: ${error.message}`)
    throw new Error(`无法获取 ${symbol.slice(2)} 在 ${dateText} 的真实行情`)
  }
}

async function searchStock(keyword) {
  const token = '17b7a0f4a2d3e4f5a6b7c8d9e0f1a2b3'
  const url = `https://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(keyword)}&type=14&token=${token}`
  const payload = await fetchJson(url)
  const result = payload?.QuotationCodeTable?.Data?.find((item) => item.Classify === 'AStock')
  if (!result) throw new Error('未找到对应的 A 股，请检查股票名称或改用 6 位代码')
  return { symbol: result.QuoteID.startsWith('1.') ? `SH${result.Code}` : `SZ${result.Code}`, name: result.Name }
}

async function resolveStock(input, recordDate) {
  const symbol = normalizeCode(input)
  if (symbol) {
    let name = symbol.slice(2)
    try {
      const found = await searchStock(symbol.slice(2))
      name = found.name
    } catch {
      // A code is already sufficient to record a stock when the search service is unavailable.
    }
    const quote = await fetchQuote(symbol, recordDate)
    return { symbol, name: quote.name || name, quote }
  }

  const keyword = String(input || '').trim()
  const aliases = {
    '贵州茅台': 'SH600519',
    '茅台': 'SH600519',
    '平安银行': 'SZ000001',
    '宁德时代': 'SZ300750',
    '招商银行': 'SH600036',
    '比亚迪': 'SZ002594',
  }
  let aliasSymbol = aliases[keyword]
  let resolvedName = keyword
  if (!aliasSymbol) {
    const found = await searchStock(keyword)
    aliasSymbol = found.symbol
    resolvedName = found.name
  }
  const quote = await fetchQuote(aliasSymbol, recordDate)
  return { symbol: aliasSymbol, name: quote.name || resolvedName, quote }
}

async function repairFallbackRecords() {
  const records = await readRecords()
  let changed = false
  for (const record of records.filter((item) => item.source === 'fallback')) {
    try {
      const quote = await fetchQuote(record.symbol, record.recordDate)
      record.name = quote.name
      record.openPrice = quote.open
      record.source = quote.source
      record.repairedAt = new Date().toISOString()
      changed = true
      console.log(`[repair] ${record.symbol} ${record.recordDate}: open=${record.openPrice}`)
    } catch (error) {
      console.error(`[repair] ${record.symbol} ${record.recordDate}: ${error.message}`)
    }
  }
  if (changed) await writeRecords(records)
}

async function updateDueRecords() {
  const records = await readRecords()
  let changed = false
  for (const record of records) {
    if (!record.t3ClosePrice && timeHasArrived(record.t3Date, t3UpdateTime)) {
      const quote = await fetchQuote(record.symbol, record.t3Date)
      record.t3ClosePrice = quote.close
      record.t3UpdatedAt = new Date().toISOString()
      changed = true
    }
    if (!record.t5ClosePrice && timeHasArrived(record.t5Date, t5UpdateTime)) {
      const quote = await fetchQuote(record.symbol, record.t5Date)
      record.t5ClosePrice = quote.close
      record.t5UpdatedAt = new Date().toISOString()
      changed = true
    }
  }
  if (changed) await writeRecords(records)
  return { changed, records }
}

app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }))

app.get('/api/stocks', async (_req, res) => {
  try {
    const records = await readRecords()
    res.json({ records: records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), job: { t3UpdateTime, t5UpdateTime } })
  } catch (error) {
    res.status(500).json({ message: error.message })
  }
})

app.post('/api/stocks', async (req, res) => {
  try {
    const input = String(req.body?.stock || '').trim()
    const recordDate = String(req.body?.date || today()).trim()
    if (!input) return res.status(400).json({ message: '请输入股票名称或 6 位股票代码' })
    if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) return res.status(400).json({ message: '记录日期格式不正确' })

    const { symbol, name, quote } = await resolveStock(input, recordDate)
    const records = await readRecords()
    const duplicate = records.find((record) => record.symbol === symbol && record.recordDate === recordDate)
    if (duplicate) return res.status(409).json({ message: '同一股票在该日期已经记录过了' })

    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      symbol,
      recordDate,
      openPrice: quote.open,
      t3Date: addTradingDays(recordDate, 3),
      t3ClosePrice: null,
      t5Date: addTradingDays(recordDate, 5),
      t5ClosePrice: null,
      createdAt: new Date().toISOString(),
      source: quote.source,
    }
    records.push(record)
    await writeRecords(records)
    res.status(201).json({ record })
  } catch (error) {
    res.status(400).json({ message: error.message })
  }
})

app.post('/api/jobs/run', async (_req, res) => {
  try {
    const result = await updateDueRecords()
    res.json({ updated: result.changed, records: result.records })
  } catch (error) {
    res.status(500).json({ message: error.message })
  }
})

app.listen(port, () => {
  console.log(`Stock tracker API running at http://localhost:${port}`)
  console.log(`Scheduled update windows: T+3 ${t3UpdateTime}, T+5 ${t5UpdateTime}`)
})

repairFallbackRecords().catch((error) => console.error('[repair]', error.message))
setInterval(() => updateDueRecords().catch((error) => console.error('[scheduler]', error.message)), 60_000)
updateDueRecords().catch((error) => console.error('[scheduler]', error.message))
