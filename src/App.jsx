import { useEffect, useMemo, useState } from 'react'
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  useMap,
} from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import 'leaflet.heat'
import { Bar, Doughnut, Line } from 'react-chartjs-2'
import { Chart as ChartJS, registerables } from 'chart.js'
import './App.css'

ChartJS.register(...registerables)

const API =
  'https://services1.arcgis.com/UWYHeuuJISiGmgXx/arcgis/rest/services/Part1_Crime_Beta/FeatureServer/0/query'
const PAGE_SIZE = 2000
const INITIAL_PAGES_PER_SIDE = 1
const BACKGROUND_PAGES_PER_SIDE = 5
const MAP_CENTER = [39.2904, -76.6122]

const COLORS = {
  HOMICIDE: '#e63946',
  SHOOTING: '#ff6b35',
  'ROBBERY - CARJACKING': '#ffd166',
  'ROBBERY - COMMERCIAL': '#ffc233',
  'ROBBERY - RESIDENCE': '#ffb000',
  'ROBBERY - STREET': '#f4a226',
  'AGG. ASSAULT': '#06d6a0',
  'COMMON ASSAULT': '#2ec4b6',
  BURGLARY: '#58a6e6',
  LARCENY: '#a78bfa',
  'LARCENY FROM AUTO': '#8b6fe8',
  'AUTO THEFT': '#64b4ff',
  ARSON: '#ff9f1c',
  RAPE: '#f72585',
}

const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function getCrimeColor(type) {
  if (!type) return '#5a6a78'
  const upper = type.toUpperCase()
  for (const key of Object.keys(COLORS)) {
    if (upper.includes(key)) return COLORS[key]
  }
  return '#5a6a78'
}

function getBadgeClass(type) {
  if (!type) return 'bb'
  const upper = type.toUpperCase()
  if (upper.includes('HOMICIDE') || upper.includes('SHOOTING')) return 'br'
  if (upper.includes('ROBBERY') || upper.includes('ARSON')) return 'bo'
  if (upper.includes('ASSAULT')) return 'bt'
  if (upper.includes('BURGLARY')) return 'bb'
  if (upper.includes('LARCENY') || upper.includes('AUTO THEFT')) return 'bp'
  return 'by'
}

function sampleData(items, maxCount) {
  if (items.length <= maxCount) return items
  const step = Math.ceil(items.length / maxCount)
  return items.filter((_, index) => index % step === 0).slice(0, maxCount)
}

function parseData(rawData) {
  return rawData
    .filter((item) => item.Latitude && item.Longitude && item.CrimeDateTime)
    .map((item) => {
      const dateTime = new Date(item.CrimeDateTime)
      return {
        year: dateTime.getFullYear(),
        month: dateTime.getMonth(),
        date: dateTime.toISOString().slice(0, 10),
        type: (item.Description || 'UNKNOWN').trim().toUpperCase(),
        district: (item.Old_District || 'UNKNOWN').trim().toUpperCase(),
        neighborhood: (item.Neighborhood || '').trim(),
        weapon: (item.Weapon || 'NA').trim(),
        location: (item.Location || '').trim(),
        lat: Number.parseFloat(item.Latitude),
        lng: Number.parseFloat(item.Longitude),
      }
    })
    .filter((item) => item.lat && item.lng && item.year >= 1970 && item.year <= 2035)
}

function mergeUniqueRows(...rowGroups) {
  const map = new Map()
  for (const group of rowGroups) {
    for (const row of group) {
      const key = `${row.CrimeDateTime}|${row.Description}|${row.Latitude}|${row.Longitude}|${row.Location}`
      if (!map.has(key)) map.set(key, row)
    }
  }
  return [...map.values()]
}

function HeatLayer({ data }) {
  const map = useMap()

  useEffect(() => {
    if (typeof L.heatLayer !== 'function') return undefined

    const heatLayer = L.heatLayer(
      data.map((item) => [item.lat, item.lng, 0.5]),
      {
        radius: 16,
        blur: 20,
        maxZoom: 16,
        gradient: {
          0.15: '#0a1628',
          0.35: '#1a237e',
          0.55: '#880d1e',
          0.75: '#e63946',
          1: '#fff7f7',
        },
      },
    ).addTo(map)

    return () => {
      map.removeLayer(heatLayer)
    }
  }, [data, map])

  return null
}

function InvalidateMapSize() {
  const map = useMap()

  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize()
    }, 100)

    return () => clearTimeout(timer)
  }, [map])

  return null
}

function App() {
  const [rawData, setRawData] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadingText, setLoadingText] = useState('Connecting to Baltimore Open Data...')
  const [loadingPercent, setLoadingPercent] = useState(0)
  const [errorText, setErrorText] = useState('')
  const [mode, setMode] = useState('heat')
  const [yearFrom, setYearFrom] = useState(1970)
  const [yearTo, setYearTo] = useState(2024)
  const [hasInitializedYearRange, setHasInitializedYearRange] = useState(false)
  const [selectedType, setSelectedType] = useState('')
  const [selectedDistrict, setSelectedDistrict] = useState('')

  const parsedData = useMemo(() => parseData(rawData), [rawData])
  const years = useMemo(() => parsedData.map((item) => item.year), [parsedData])

  useEffect(() => {
    if (years.length === 0 || hasInitializedYearRange) return
    const minYear = Math.min(...years)
    const maxYear = Math.max(...years)
    setYearFrom(minYear)
    setYearTo(maxYear)
    setHasInitializedYearRange(true)
  }, [hasInitializedYearRange, years])

  useEffect(() => {
    async function fetchAllData() {
      try {
        async function fetchPages(orderByFields, pages, startOffset = 0) {
          const rows = []
          let offset = startOffset

          for (let page = 0; page < pages; page += 1) {
            const params = new URLSearchParams({
              outFields:
                'CrimeDateTime,Description,Old_District,Neighborhood,Weapon,Location,Latitude,Longitude',
              where: '1=1',
              f: 'json',
              resultOffset: `${offset}`,
              resultRecordCount: `${PAGE_SIZE}`,
              orderByFields,
            })

            const response = await fetch(`${API}?${params.toString()}`)
            const json = await response.json()
            const features = json.features || []
            const pageRows = features.map((item) => item.attributes)
            rows.push(...pageRows)
            offset += pageRows.length

            if (pageRows.length < PAGE_SIZE) break
          }

          return rows
        }

        setLoadingText('Loading latest and historical snapshots...')
        const [newestInitialRows, oldestInitialRows] = await Promise.all([
          fetchPages('CrimeDateTime DESC', INITIAL_PAGES_PER_SIDE, 0),
          fetchPages('CrimeDateTime ASC', INITIAL_PAGES_PER_SIDE, 0),
        ])

        const initialRows = mergeUniqueRows(newestInitialRows, oldestInitialRows)
        setRawData(initialRows)
        setLoadingPercent(100)
        setLoadingText(`Loaded ${initialRows.length.toLocaleString()} records`)
        setTimeout(() => {
          setIsLoading(false)
        }, 250)

        setLoadingText('Loading more records in background...')
        const [newestBackgroundRows, oldestBackgroundRows] = await Promise.all([
          fetchPages('CrimeDateTime DESC', BACKGROUND_PAGES_PER_SIDE, INITIAL_PAGES_PER_SIDE * PAGE_SIZE),
          fetchPages('CrimeDateTime ASC', BACKGROUND_PAGES_PER_SIDE, INITIAL_PAGES_PER_SIDE * PAGE_SIZE),
        ])

        const finalRows = mergeUniqueRows(
          initialRows,
          newestBackgroundRows,
          oldestBackgroundRows,
        )
        setRawData(finalRows)
      } catch (error) {
        setErrorText(error.message)
        setIsLoading(false)
      }
    }

    fetchAllData()
  }, [])

  const heatmapAvailable = typeof L.heatLayer === 'function'

  useEffect(() => {
    if (!heatmapAvailable && mode === 'heat') {
      setMode('dots')
    }
  }, [heatmapAvailable, mode])

  const types = useMemo(
    () => [...new Set(parsedData.map((item) => item.type))].sort(),
    [parsedData],
  )
  const districts = useMemo(
    () => [...new Set(parsedData.map((item) => item.district))].filter(Boolean).sort(),
    [parsedData],
  )

  const filteredData = useMemo(
    () =>
      parsedData.filter(
        (item) =>
          item.year >= yearFrom &&
          item.year <= yearTo &&
          (!selectedType || item.type === selectedType) &&
          (!selectedDistrict || item.district === selectedDistrict),
      ),
    [parsedData, selectedDistrict, selectedType, yearFrom, yearTo],
  )

  const dateRange = useMemo(() => {
    if (filteredData.length === 0) return '—'
    const dates = filteredData.map((item) => item.date).sort()
    return `${dates[0]} -> ${dates[dates.length - 1]}`
  }, [filteredData])

  const stats = useMemo(() => {
    const total = filteredData.length
    const homicide = filteredData.filter((item) => item.type.includes('HOMICIDE')).length
    const shooting = filteredData.filter((item) => item.type.includes('SHOOTING')).length

    const yearCounts = {}
    const neighborhoodCounts = {}
    filteredData.forEach((item) => {
      yearCounts[item.year] = (yearCounts[item.year] || 0) + 1
      if (item.neighborhood) {
        neighborhoodCounts[item.neighborhood] = (neighborhoodCounts[item.neighborhood] || 0) + 1
      }
    })

    const peakYear = Object.keys(yearCounts).sort((a, b) => yearCounts[b] - yearCounts[a])[0] || '—'
    const topNeighborhood =
      Object.keys(neighborhoodCounts).sort(
        (a, b) => neighborhoodCounts[b] - neighborhoodCounts[a],
      )[0] || '—'

    return {
      total,
      homicide,
      shooting,
      yearCounts,
      peakYear,
      topNeighborhood,
      topNeighborhoodCount: neighborhoodCounts[topNeighborhood] || 0,
    }
  }, [filteredData])

  const chartData = useMemo(() => {
    const yearCounts = {}
    const typeCounts = {}
    const monthCounts = new Array(12).fill(0)

    filteredData.forEach((item) => {
      yearCounts[item.year] = (yearCounts[item.year] || 0) + 1
      typeCounts[item.type] = (typeCounts[item.type] || 0) + 1
      monthCounts[item.month] += 1
    })

    const yearLabels = Object.keys(yearCounts).sort()
    const topTypes = Object.entries(typeCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 9)

    return {
      trend: {
        labels: yearLabels,
        datasets: [
          {
            data: yearLabels.map((label) => yearCounts[label]),
            borderColor: '#e63946',
            backgroundColor: 'rgba(230,57,70,.1)',
            borderWidth: 1.5,
            pointRadius: 0,
            fill: true,
            tension: 0.35,
          },
        ],
      },
      type: {
        labels: topTypes.map((entry) => entry[0]),
        datasets: [
          {
            data: topTypes.map((entry) => entry[1]),
            backgroundColor: topTypes.map((entry) => getCrimeColor(entry[0])),
            borderColor: '#0d1117',
            borderWidth: 2,
          },
        ],
      },
      month: {
        labels: monthLabels,
        datasets: [
          {
            data: monthCounts,
            backgroundColor: monthCounts.map((_, index) =>
              index >= 5 && index <= 8 ? '#e63946' : '#1a2d3d',
            ),
            borderRadius: 2,
          },
        ],
      },
    }
  }, [filteredData])

  const districtRankings = useMemo(() => {
    const counts = {}
    filteredData.forEach((item) => {
      counts[item.district] = (counts[item.district] || 0) + 1
    })
    return Object.entries(counts).sort((a, b) => b[1] - a[1])
  }, [filteredData])

  const mapPointData = useMemo(() => sampleData(filteredData, 2000), [filteredData])
  const minYear = years.length ? Math.min(...years) : 1970
  const maxYear = years.length ? Math.max(...years) : 2024

  return (
    <>
      {isLoading && (
        <div id="loader">
          <div className="loader-title">
            Baltimore <span>Crime</span> Intelligence
          </div>
          <div className="progress-track">
            <div className="progress-bar" style={{ width: `${loadingPercent}%` }} />
          </div>
          <div className="loader-sub">{loadingText}</div>
        </div>
      )}

      <header>
        <div className="logo">
          <span className="logo-dot" />
          Baltimore Crime Intelligence
        </div>
        <div className="header-meta">
          Source: <b>Baltimore City Open Data (ArcGIS)</b> | Records:{' '}
          <b>{filteredData.length.toLocaleString()}</b> | Range: <b>{dateRange}</b>
        </div>
      </header>

      <div className="filters">
        <span className="fl">Year</span>
        <div className="rg">
          <input
            type="range"
            min={minYear}
            max={Math.max(minYear, maxYear - 1)}
            value={yearFrom}
            onChange={(event) => {
              const nextFrom = Number(event.target.value)
              setYearFrom(nextFrom)
              if (nextFrom > yearTo) setYearTo(nextFrom)
            }}
          />
          <span className="rv">{yearFrom}</span>
          <span className="dash">-</span>
          <input
            type="range"
            min={Math.min(maxYear, minYear + 1)}
            max={maxYear}
            value={yearTo}
            onChange={(event) => {
              const nextTo = Number(event.target.value)
              setYearTo(nextTo)
              if (nextTo < yearFrom) setYearFrom(nextTo)
            }}
          />
          <span className="rv">{yearTo}</span>
        </div>

        <span className="fl">Type</span>
        <select value={selectedType} onChange={(event) => setSelectedType(event.target.value)}>
          <option value="">All Types</option>
          {types.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>

        <span className="fl">District</span>
        <select
          value={selectedDistrict}
          onChange={(event) => setSelectedDistrict(event.target.value)}
        >
          <option value="">All Districts</option>
          {districts.map((district) => (
            <option key={district} value={district}>
              {district}
            </option>
          ))}
        </select>

        <span className="fl">Map</span>
        <button
          type="button"
          className={`btn ${mode === 'heat' ? 'on' : ''}`}
          disabled={!heatmapAvailable}
          onClick={() => setMode('heat')}
        >
          Heatmap
        </button>
        <button
          type="button"
          className={`btn ${mode === 'dots' ? 'on' : ''}`}
          onClick={() => setMode('dots')}
        >
          Incidents
        </button>
      </div>

      {!!errorText && <p className="error">Failed to load data: {errorText}</p>}

      <div className="stats-row">
        <div className="sc">
          <div className="sl">Total Incidents</div>
          <div className="sv">{stats.total.toLocaleString()}</div>
          <div className="ss">across {Object.keys(stats.yearCounts).length} years</div>
        </div>
        <div className="sc">
          <div className="sl">Homicides</div>
          <div className="sv">{stats.homicide.toLocaleString()}</div>
          <div className="ss">
            {stats.total > 0 ? `${((stats.homicide / stats.total) * 100).toFixed(1)}% of total` : '—'}
          </div>
        </div>
        <div className="sc">
          <div className="sl">Shootings</div>
          <div className="sv">{stats.shooting.toLocaleString()}</div>
          <div className="ss">
            {stats.total > 0 ? `${((stats.shooting / stats.total) * 100).toFixed(1)}% of total` : '—'}
          </div>
        </div>
        <div className="sc">
          <div className="sl">Peak Year</div>
          <div className="sv">{stats.peakYear}</div>
          <div className="ss">{stats.yearCounts[stats.peakYear]?.toLocaleString() || 0} incidents</div>
        </div>
        <div className="sc">
          <div className="sl">Top Neighborhood</div>
          <div className="sv s4">{stats.topNeighborhood}</div>
          <div className="ss">{stats.topNeighborhoodCount.toLocaleString()} incidents</div>
        </div>
      </div>

      <div className="main-grid">
        <div className="panel">
          <div className="ph">
            <strong>Incident Map</strong>
            <span className="pill">
              {mode === 'heat' && heatmapAvailable ? 'HEATMAP' : 'INCIDENTS'}
            </span>
          </div>
          <MapContainer center={MAP_CENTER} zoom={12} scrollWheelZoom className="map">
            <InvalidateMapSize />
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {mode === 'heat' && heatmapAvailable ? (
              <HeatLayer data={filteredData} />
            ) : (
              mapPointData.map((item, index) => (
                <CircleMarker
                  key={`${item.date}-${item.lat}-${item.lng}-${index}`}
                  center={[item.lat, item.lng]}
                  radius={4}
                  pathOptions={{ color: 'transparent', fillColor: getCrimeColor(item.type), fillOpacity: 0.72 }}
                >
                  <Popup>
                    <div className="popup-title" style={{ color: getCrimeColor(item.type) }}>
                      {item.type}
                    </div>
                    <div>{item.date}</div>
                    <div>{item.location || 'Unknown location'}</div>
                    <div>{item.neighborhood || item.district}</div>
                    <div>{item.weapon}</div>
                  </Popup>
                </CircleMarker>
              ))
            )}
          </MapContainer>
        </div>

        <div className="sidebar">
          <div className="panel">
            <div className="ph">
              <strong>Crimes per Year</strong>
              <span className="pill">TREND</span>
            </div>
            <div className="cw">
              <Line
                data={chartData.trend}
                options={{
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                  scales: {
                    x: { ticks: { maxTicksLimit: 7 }, grid: { color: '#111b24' } },
                    y: { ticks: { maxTicksLimit: 4 }, grid: { color: '#111b24' } },
                  },
                }}
              />
            </div>
          </div>

          <div className="panel">
            <div className="ph">
              <strong>By Type</strong>
              <span className="pill">BREAKDOWN</span>
            </div>
            <div className="cw">
              <Doughnut
                data={chartData.type}
                options={{
                  maintainAspectRatio: false,
                  cutout: '58%',
                  plugins: {
                    legend: { position: 'right', labels: { boxWidth: 8, padding: 8, font: { size: 9 } } },
                  },
                }}
              />
            </div>
          </div>
        </div>

        <div className="bottom-row">
          <div className="panel">
            <div className="ph">
              <strong>Recent Incidents</strong>
              <span className="pill">{filteredData.length.toLocaleString()} RECORDS</span>
            </div>
            <div className="ts">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Neighborhood</th>
                    <th>Location</th>
                    <th>Weapon</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredData.slice(0, 60).map((item, index) => (
                    <tr key={`${item.date}-${index}`}>
                      <td className="muted">{item.date}</td>
                      <td>
                        <span className={`badge ${getBadgeClass(item.type)}`}>{item.type}</span>
                      </td>
                      <td>{item.neighborhood || '—'}</td>
                      <td className="muted td-ellipsis">{item.location}</td>
                      <td className="muted">{item.weapon}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel">
            <div className="ph">
              <strong>Monthly Pattern</strong>
              <span className="pill">AVG</span>
            </div>
            <div className="cw">
              <Bar
                data={chartData.month}
                options={{
                  maintainAspectRatio: false,
                  plugins: { legend: { display: false } },
                  scales: {
                    x: { grid: { display: false } },
                    y: { ticks: { maxTicksLimit: 4 }, grid: { color: '#111b24' } },
                  },
                }}
              />
            </div>
          </div>

          <div className="panel">
            <div className="ph">
              <strong>By District</strong>
              <span className="pill">RANKED</span>
            </div>
            <div className="ds">
              {districtRankings.map(([name, count], index) => {
                const max = districtRankings[0]?.[1] || 1
                const width = Math.round((count / max) * 100)
                return (
                  <div className="dr" key={name}>
                    <div className="drk">#{index + 1}</div>
                    <div className="drn">{name}</div>
                    <div className="dbw">
                      <div className="db" style={{ width: `${width}%` }} />
                    </div>
                    <div className="drc">{count.toLocaleString()}</div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

export default App
