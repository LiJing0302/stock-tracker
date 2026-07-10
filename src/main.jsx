import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownToLine, ArrowRight, CalendarDays, Check, Clock3, LayoutGrid, LoaderCircle, Plus, RefreshCw, Search, TrendingUp, X } from 'lucide-react'
import './styles.css'

const today = new Date().toISOString().slice(0, 10)
const formatPrice = (value) => value == null ? '--' : `¥${Number(value).toFixed(2)}`
const formatChange = (record) => {
  if (record.t3ClosePrice == null) return null
  return ((record.t3ClosePrice - record.openPrice) / record.openPrice) * 100
}

async function request(url, options) {
  const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options })
  const payload = await response.json()
  if (!response.ok) throw new Error(payload.message || '请求失败，请稍后重试')
  return payload
}

function App() {
  const [view, setView] = useState('record')
  const [stock, setStock] = useState('')
  const [date, setDate] = useState(today)
  const [records, setRecords] = useState([])
  const [job, setJob] = useState({ t3UpdateTime: '15:05', t5UpdateTime: '15:05' })
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState(null)
  const [query, setQuery] = useState('')

  const loadRecords = async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true)
    try {
      const payload = await request('/api/stocks')
      setRecords(payload.records)
      setJob(payload.job)
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      if (showSpinner) setRefreshing(false)
    }
  }

  useEffect(() => { loadRecords() }, [])

  const filteredRecords = useMemo(() => {
    const search = query.trim().toLowerCase()
    if (!search) return records
    return records.filter((record) => `${record.name}${record.symbol}${record.recordDate}`.toLowerCase().includes(search))
  }, [records, query])

  const stats = useMemo(() => ({
    total: records.length,
    pending: records.filter((record) => record.t3ClosePrice == null || record.t5ClosePrice == null).length,
    completed: records.filter((record) => record.t5ClosePrice != null).length,
  }), [records])

  const taskStats = useMemo(() => {
    const t3Pending = records.filter((record) => record.t3ClosePrice == null).length
    const t5Pending = records.filter((record) => record.t5ClosePrice == null).length
    return { t3Pending, t5Pending, total: t3Pending + t5Pending }
  }, [records])

  const scheduledTasks = useMemo(() => records.flatMap((record) => {
    const tasks = []
    if (record.t3ClosePrice == null) tasks.push({ id: `${record.id}-t3`, name: `${record.name} T+3 收盘价`, date: record.t3Date, time: job.t3UpdateTime })
    if (record.t5ClosePrice == null) tasks.push({ id: `${record.id}-t5`, name: `${record.name} T+5 收盘价`, date: record.t5Date, time: job.t5UpdateTime })
    return tasks
  }).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)), [records, job])

  const submitRecord = async (event) => {
    event.preventDefault()
    if (!stock.trim()) {
      setNotice({ type: 'error', text: '请输入股票名称或 6 位股票代码' })
      return
    }
    setLoading(true)
    setNotice(null)
    try {
      const payload = await request('/api/stocks', { method: 'POST', body: JSON.stringify({ stock, date }) })
      setRecords((current) => [payload.record, ...current])
      setStock('')
      setNotice({ type: 'success', text: `${payload.record.name} 已加入跟踪` })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setLoading(false)
    }
  }

  const runJob = async () => {
    setRefreshing(true)
    try {
      const payload = await request('/api/jobs/run', { method: 'POST' })
      setRecords(payload.records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
      setNotice({ type: 'success', text: payload.updated ? '到期行情已更新' : '暂无到期的行情任务' })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setRefreshing(false)
    }
  }

  const exportCsv = () => {
    const header = ['股票名', '股票号', '当前日期', '当前日期开盘价', 'T+3 收盘价', 'T+3 跌涨幅', 'T+5 收盘价']
    const rows = filteredRecords.map((record) => [record.name, record.symbol, record.recordDate, record.openPrice, record.t3ClosePrice ?? '', formatChange(record) == null ? '' : `${formatChange(record).toFixed(2)}%`, record.t5ClosePrice ?? ''])
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\n')
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8;' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `股票跟踪-${today}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><TrendingUp size={18} /></span><span>晨线</span></div>
      <p className="brand-caption">A股观察台</p>
      <nav className="main-nav" aria-label="主导航">
        <button className={view === 'record' ? 'nav-item active' : 'nav-item'} onClick={() => setView('record')}><Plus size={18} /><span>记录股票</span><ArrowRight className="nav-arrow" size={15} /></button>
        <button className={view === 'table' ? 'nav-item active' : 'nav-item'} onClick={() => setView('table')}><LayoutGrid size={18} /><span>查看表格</span><ArrowRight className="nav-arrow" size={15} /></button>
      </nav>
      <div className="sidebar-note"><div className="note-icon"><Clock3 size={16} /></div><div><strong>自动更新</strong><span>T+3 / T+5 收盘后获取</span></div></div>
      <div className="sidebar-footer"><span className="status-dot" /> 服务运行中</div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div><span className="eyebrow">TRACKING DESK / 01</span><h1>{view === 'record' ? '记录一只股票' : '跟踪记录表'}</h1></div><div className="topbar-date"><CalendarDays size={16} /><span>{new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date())}</span></div></header>

      {notice && <div className={`notice ${notice.type}`}><span>{notice.type === 'success' ? <Check size={16} /> : <X size={16} />}</span>{notice.text}<button aria-label="关闭提示" onClick={() => setNotice(null)}><X size={15} /></button></div>}

      {view === 'record' ? <section className="record-view">
        <div className="intro-copy"><span className="section-kicker">NEW OBSERVATION</span><h2>从今天开始，<br /><em>让数据自己回来。</em></h2><p>记录开盘价，系统会在 T+3 和 T+5 交易日自动补全收盘价，让每一次观察都有迹可循。</p></div>
        <form className="record-form" onSubmit={submitRecord}>
          <div className="form-heading"><span>01</span><div><h3>添加观察对象</h3><p>支持输入股票名称或 6 位股票代码</p></div></div>
          <label className="field-label" htmlFor="stock">股票名称 / 股票号</label>
          <div className="search-input"><Search size={19} /><input id="stock" value={stock} onChange={(event) => setStock(event.target.value)} placeholder="例如：贵州茅台 / 600519" autoComplete="off" /><kbd>⌘ K</kbd></div>
          <label className="field-label" htmlFor="record-date">记录日期</label>
          <div className="date-input"><CalendarDays size={18} /><input id="record-date" type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} /></div>
          <button className="primary-button" type="submit" disabled={loading}>{loading ? <LoaderCircle className="spin" size={18} /> : <Plus size={18} />}<span>{loading ? '正在获取行情…' : '开始跟踪'}</span><ArrowRight size={17} /></button>
          <div className="form-footnote"><span className="info-mark">i</span> 系统将获取该交易日开盘价，并计算后续交易日节点</div>
        </form>
        <div className="recent-strip"><div><span className="section-kicker">RECENTLY ADDED</span><h3>最近记录</h3></div><button className="text-button" onClick={() => setView('table')}>查看全部 <ArrowRight size={15} /></button>{records.slice(0, 3).map((record) => <button className="recent-item" key={record.id} onClick={() => setView('table')}><span className="stock-avatar">{record.name.slice(0, 1)}</span><span className="recent-name"><strong>{record.name}</strong><small>{record.symbol.slice(2)} · {record.recordDate}</small></span><span className="recent-price">{formatPrice(record.openPrice)}</span><ArrowRight size={15} /></button>)}{records.length === 0 && <div className="empty-recent">还没有记录，添加你的第一只观察股票</div>}</div>
      </section> : <section className="table-view">
        <div className="table-summary"><div><span className="section-kicker">PORTFOLIO LOG</span><h2>所有跟踪记录</h2><p>定时任务会在交易日收盘后更新 T+3 / T+5 数据</p></div><div className="summary-stats"><div><strong>{stats.total}</strong><span>总记录</span></div><div><strong>{stats.pending}</strong><span>跟踪中</span></div><div><strong>{stats.completed}</strong><span>已完成</span></div></div></div>
        <div className="table-toolbar"><div className="toolbar-search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索股票名称、代码或日期" /></div><button className="outline-button" onClick={() => loadRecords(true)} disabled={refreshing}>{refreshing ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />} 刷新</button><button className="outline-button export-button" onClick={exportCsv} disabled={!filteredRecords.length}><ArrowDownToLine size={16} /> 导出 CSV</button></div>
        <div className="table-wrap"><table><thead><tr><th>股票名</th><th>股票号</th><th>当前日期</th><th>当前日期开盘价</th><th>T+3 收盘价</th><th>T+3 跌涨幅</th><th>T+5 收盘价</th><th>状态</th></tr></thead><tbody>{filteredRecords.map((record) => { const change = formatChange(record); return <tr key={record.id}><td><div className="table-stock"><span className="stock-avatar">{record.name.slice(0, 1)}</span><strong>{record.name}</strong></div></td><td><code>{record.symbol.slice(2)}</code></td><td>{record.recordDate}</td><td className="number">{formatPrice(record.openPrice)}</td><td className="number">{formatPrice(record.t3ClosePrice)}</td><td className={change == null ? 'muted number' : change >= 0 ? 'up number' : 'down number'}>{change == null ? '--' : `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`}</td><td className="number">{formatPrice(record.t5ClosePrice)}</td><td><span className={record.t5ClosePrice != null ? 'status-badge done' : 'status-badge pending'}><span />{record.t5ClosePrice != null ? '已完成' : '跟踪中'}</span></td></tr>})}</tbody></table>{filteredRecords.length === 0 && <div className="empty-table"><LayoutGrid size={28} /><strong>{query ? '没有匹配的记录' : '暂无股票记录'}</strong><span>{query ? '试试其他搜索词' : '从“记录股票”开始添加第一条观察记录'}</span></div>}</div>
        <div className="task-panel"><div className="task-panel-header"><div><span className="section-kicker">SCHEDULED TASKS</span><h3>定时任务列表</h3></div><div className="task-panel-meta"><span className="status-dot" /> {taskStats.total} 条待执行</div></div>{scheduledTasks.length > 0 ? <div className="task-list"><div className="task-list-head"><span>任务名称</span><span>触发时间</span></div>{scheduledTasks.map((task) => <div className="task-row" key={task.id}><div className="task-name"><span className="task-stage">{task.name.includes('T+3') ? 'T+3' : 'T+5'}</span><strong>{task.name}</strong></div><time>{task.date} <b>{task.time}</b></time></div>)}</div> : <div className="task-empty"><span className="status-dot" /> 当前没有待执行的定时任务</div>}<div className="task-panel-footer"><div><Clock3 size={14} /> T+3 {job.t3UpdateTime} · T+5 {job.t5UpdateTime} 触发</div><button onClick={runJob}>立即检查 <ArrowRight size={15} /></button></div></div>
      </section>}
    </main>
  </div>
}

createRoot(document.getElementById('root')).render(<App />)
