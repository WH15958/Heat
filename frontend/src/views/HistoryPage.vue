<template>
  <div class="history-page">
    <el-card shadow="hover">
      <template #header>
        <div ref="historyHeaderRef" class="card-header">
          <span>实验历史记录</span>
          <div>
            <span v-if="selectedRuns.length > 0" class="selection-count">已选 {{ selectedRuns.length }} 条</span>
            <el-button size="small" type="primary" @click="exportSelectedRuns" :disabled="selectedRuns.length === 0" :loading="exporting">导出选中</el-button>
            <el-button size="small" type="danger" @click="deleteSelectedRuns" :disabled="selectedRuns.length === 0" :loading="deleting">删除选中</el-button>
            <el-button size="small" type="danger" @click="deleteAll" :disabled="runs.length === 0||!!batchFilter" :loading="deleting">清空全部</el-button>
            <el-button size="small" @click="loadRuns" :loading="loading">刷新</el-button>
          </div>
        </div>
      </template>

      <p v-if="batchFilter">本批历史 · {{ batchFilter }}（含预充和正式组） <router-link to="/history">查看全部</router-link></p>
      <el-alert v-if="historyError" :title="historyError" type="error" :closable="false" />
      <div v-if="loading" class="empty-state">正在加载历史记录…</div>
      <div v-else-if="runs.length === 0 && !historyError" class="empty-state">
        暂无历史记录，运行实验后自动保存
      </div>

      <div v-else-if="runs.length > 0" ref="historyTableShellRef">
      <el-table :data="runs" stripe :max-height="historyTableMaxHeight" scrollbar-always-on style="width: 100%" @row-click="handleRowClick" @selection-change="handleSelectionChange">
        <el-table-column type="selection" width="48" />
        <el-table-column prop="run_id" label="Run ID" width="220" />
        <el-table-column prop="experiment_name" label="实验名称" width="200" />
        <el-table-column label="产物瓶 / 收取" width="165"><template #default="{ row }"><span v-if="row.metadata?.bottle_number!=null">{{ collectionLocationLabel(row.metadata) }} · {{ collectionStatusLabel(row.metadata.collection_status) }}</span><span v-else>—</span></template></el-table-column>
        <el-table-column prop="status" label="状态" width="180">
          <template #default="{ row }">
            <el-tag :type="statusTagType(row.status)" size="small">{{ statusLabel(row.status) }}</el-tag>
            <el-tag v-if="row.persistence_status === 'error'" type="danger" size="small" style="margin-left: 4px">记录失败</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="started_at" label="开始时间" width="180">
          <template #default="{ row }">
            {{ formatTime(row.started_at) }}
          </template>
        </el-table-column>
        <el-table-column prop="total_duration" label="总耗时" width="100">
          <template #default="{ row }">
            {{ row.total_duration ? row.total_duration.toFixed(1) + 's' : '-' }}
          </template>
        </el-table-column>
        <el-table-column label="步骤" width="120">
          <template #default="{ row }">
            <span style="color: #67c23a">{{ row.completed_steps || 0 }}</span>
            <span style="color: #909399"> / </span>
            <span>{{ row.total_steps || 0 }}</span>
            <span v-if="row.failed_steps" style="color: #f56c6c; margin-left: 4px">
              ({{ row.failed_steps }} 失败)
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="experiment_file" label="文件" />
        <el-table-column label="操作" width="150" fixed="right">
          <template #default="{ row }">
            <el-button type="danger" size="small" link @click.stop="deleteRun(row)" :loading="deleting">删除</el-button>
            <el-button v-if="row.metadata?.batch_id" type="danger" size="small" link @click.stop="deleteBatch(row.metadata.batch_id)" :loading="deleting">删除整批</el-button>
          </template>
        </el-table-column>
      </el-table>
      </div>
    </el-card>

    <el-dialog v-model="detailVisible" :title="detailTitle" width="min(1100px, 94vw)" top="5vh">
      <el-alert v-if="detailError" :title="detailError" type="error" :closable="false" show-icon />
      <div v-if="detailLoading" class="empty-state">正在加载记录详情…</div>
      <div v-else-if="detailData">
        <el-descriptions :column="3" border size="small" style="margin-bottom: 16px">
          <el-descriptions-item label="Run ID">{{ detailData.run_id }}</el-descriptions-item>
          <el-descriptions-item label="状态">
            <el-tag :type="statusTagType(detailData.status)" size="small">{{ statusLabel(detailData.status) }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="追踪记录">
            <el-tag :type="detailData.persistence_status === 'error' ? 'danger' : detailData.persistence_status === 'ok' ? 'success' : 'info'" size="small">
              {{ detailData.persistence_status === 'error' ? '失败' : detailData.persistence_status === 'ok' ? '正常' : '旧记录未标注' }}
            </el-tag>
            <span v-if="detailData.persistence_errors?.length" style="color: #f56c6c; margin-left: 8px">
              {{ detailData.persistence_errors.join('; ') }}
            </span>
          </el-descriptions-item>
          <el-descriptions-item label="总耗时">{{ detailData.total_duration?.toFixed(1) }}s</el-descriptions-item>
          <el-descriptions-item label="开始时间">{{ formatTime(detailData.started_at) }}</el-descriptions-item>
          <el-descriptions-item label="结束时间">{{ formatTime(detailData.finished_at) }}</el-descriptions-item>
          <el-descriptions-item v-if="detailData.metadata?.bottle_number!=null" label="产物瓶">{{ collectionLocationLabel(detailData.metadata) }} · {{ detailData.metadata.collection_device_id || '转盘' }}</el-descriptions-item>
          <el-descriptions-item v-if="detailData.metadata?.collection_status" label="产物收取">{{ collectionStatusLabel(detailData.metadata.collection_status) }}<span v-if="detailData.metadata.collection_status==='possibly_partial'">（请现场核对，不视为完整收取）</span></el-descriptions-item>
          <el-descriptions-item label="步骤统计">
            完成 {{ detailData.completed_steps }} / 失败 {{ detailData.failed_steps }} / 共 {{ detailData.total_steps }}
          </el-descriptions-item>
        </el-descriptions>

        <h4 style="margin: 12px 0 8px">步骤详情</h4>
        <SyringeHistory :series="detailData.sensor_data?.syringe_pumps" />
        <div v-for="(states, id) in detailData.sensor_data?.valves || {}" :key="id">
          <h4>三通阀 {{ id }} 状态记录（继电器读回）</h4>
          <el-table :data="states" size="small" max-height="200">
            <el-table-column prop="t" label="时间（秒）" />
            <el-table-column label="流路位置"><template #default="{ row }">{{ row.read_ok ? row.position : '未知 / 读取失败' }}</template></el-table-column>
          </el-table>
        </div>
        <el-table :data="detailData.steps || []" stripe size="small" max-height="400">
          <el-table-column prop="step_index" label="#" width="50" />
          <el-table-column prop="step_id" label="步骤ID" width="150" />
          <el-table-column prop="action_type" label="动作" width="180" />
          <el-table-column prop="status" label="状态" width="80">
            <template #default="{ row }">
              <el-tag :type="statusTagType(row.status)" size="small">{{ statusLabel(row.status) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="duration" label="耗时" width="80">
            <template #default="{ row }">
              {{ row.duration ? row.duration.toFixed(1) + 's' : '-' }}
            </template>
          </el-table-column>
          <el-table-column prop="started_at" label="开始" width="160">
            <template #default="{ row }">
              {{ formatTime(row.started_at) }}
            </template>
          </el-table-column>
          <el-table-column prop="error" label="错误">
            <template #default="{ row }">
              <span v-if="row.error" style="color: #f56c6c">{{ row.error }}</span>
              <span v-else style="color: #c0c4cc">-</span>
            </template>
          </el-table-column>
          <el-table-column label="设备结果" min-width="220">
            <template #default="{ row }">
              <span v-if="row.device_result">{{ JSON.stringify(row.device_result) }}</span>
              <span v-else style="color: #c0c4cc">-</span>
            </template>
          </el-table-column>
        </el-table>

        <div style="margin-top: 16px; text-align: right">
          <el-button type="danger" size="small" @click="deleteFromDetail" :loading="deleting">删除此记录</el-button>
          <el-button type="primary" size="small" @click="exportRunLog">导出此记录</el-button>
        </div>

        <div v-if="hasSensorData" style="margin-top: 20px">
          <h4 style="margin: 0 0 12px">实验报告曲线</h4>
          <el-card shadow="never" v-if="hasHeaterData" style="margin-bottom: 16px">
            <template #header><span>温度曲线</span></template>
            <div ref="reportTempChartRef" style="width: 100%; height: 320px"></div>
          </el-card>
          <el-card shadow="never" v-if="hasMicrowaveData" style="margin-bottom: 16px">
            <template #header><span>微波反应温度曲线</span></template>
            <div ref="reportMicrowaveTempChartRef" style="width: 100%; height: 320px"></div>
          </el-card>
          <el-card shadow="never" v-if="hasMicrowavePowerCurrentData" style="margin-bottom: 16px">
            <template #header><span>微波功率 / 电流曲线</span></template>
            <div ref="reportMicrowavePowerChartRef" style="width: 100%; height: 320px"></div>
          </el-card>
          <el-card shadow="never" v-if="hasPumpData" style="margin-bottom: 16px">
            <template #header><span>流量曲线</span></template>
            <div ref="reportFlowChartRef" style="width: 100%; height: 320px"></div>
          </el-card>
          <el-card shadow="never" v-if="hasPumpData">
            <template #header><span>估算累计体积曲线</span></template>
            <p>由有效运行采样估算，并非实测液量。未知区间后不再累计；RPM、未知或混合单位不估算体积。</p>
            <div ref="reportVolumeChartRef" style="width: 100%; height: 320px"></div>
          </el-card>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import axios from 'axios'
import {useRoute, useRouter} from 'vue-router'
import {collectionLocationLabel} from '../experiment/guidedCollection'
import {batchRunIds,collectionStatusLabel} from '../experiment/guidedProgress'
import { ElMessage, ElMessageBox } from 'element-plus'
import { init, type ECharts, type LineSeriesOption } from '../lib/echarts'
import SyringeHistory from '../components/SyringeHistory.vue'

interface TimePoint {
  t: number
  v: number | null
}

interface StatusPoint {
  t: number
  v: boolean | null
}

interface HeaterSensorData {
  pv: TimePoint[]
  sv: TimePoint[]
}

interface ChannelSensorData {
  flow_rate: TimePoint[]
  volume: TimePoint[]
  running?: StatusPoint[]
  read_ok?: StatusPoint[]
  flow_unit?: string
}

interface MicrowaveSensorData {
  material_temperature?: TimePoint[]
  power_percent?: TimePoint[]
  current?: TimePoint[]
  runtime_seconds?: TimePoint[]
}

interface SensorData {
  valves?: Record<string, { t: number; read_ok: boolean; position: string | null }[]>
  syringe_pumps?: Record<string, { position?: TimePoint[]; theoretical_volume_ul?: TimePoint[]; states?: unknown[] }>
  heaters: Record<string, HeaterSensorData>
  pumps: Record<string, Record<string, ChannelSensorData>>
  microwaves?: Record<string, MicrowaveSensorData>
}

interface RunData {
  metadata?: {batch_id?:string;bottle_number?:number;collection_ring?:number;ring_bottle_number?:number;collection_device_id?:string;collection_status?:string}
  run_id: string
  experiment_name: string
  experiment_file: string
  status: string
  started_at: string
  finished_at: string
  total_duration: number
  total_steps: number
  completed_steps: number
  failed_steps: number
  persistence_status?: string
  log_saved?: boolean | null
  sample_record_saved?: boolean | null
  persistence_errors?: string[]
  steps: any[]
  log_file: string
  sensor_data?: SensorData
}

const runs = ref<RunData[]>([])
const route=useRoute()
const router=useRouter()
const batchFilter=computed(()=>typeof route.query.batch_id==='string'?route.query.batch_id:'')
const historyError=ref('')
let historySequence=0
let detailSequence=0
let componentActive=true
watch(batchFilter,()=>{
  selectedRuns.value=[]
  detailSequence++
  detailVisible.value=false
  detailData.value=null
  detailError.value=''
  void loadRuns()
})
const historyHeaderRef = ref<HTMLElement>()
const historyTableShellRef = ref<HTMLElement>()
const historyTableMaxHeight = ref<number>()
let historyHeaderObserver: ResizeObserver | null = null

async function resizeHistoryTable() {
  await nextTick()
  if (!historyTableShellRef.value) return
  const tableTop = historyTableShellRef.value.getBoundingClientRect().top + window.scrollY
  historyTableMaxHeight.value = Math.max(160, window.innerHeight - tableTop - 24)
}

watch(historyTableShellRef, resizeHistoryTable, { flush: 'post' })
const selectedRuns = ref<RunData[]>([])
const loading = ref(false)
const deleting = ref(false)
const exporting = ref(false)
const detailVisible = ref(false)
const detailData = ref<RunData | null>(null)
const detailTitle = ref('')
const detailLoading = ref(false)
const detailError = ref('')
watch(detailVisible, visible => {
  if (!visible) {
    detailSequence++
    detailLoading.value=false
    detailError.value=''
    detailData.value=null
    disposeReportCharts()
  }
})
const reportTempChartRef = ref<HTMLElement>()
const reportMicrowaveTempChartRef = ref<HTMLElement>()
const reportMicrowavePowerChartRef = ref<HTMLElement>()
const reportFlowChartRef = ref<HTMLElement>()
const reportVolumeChartRef = ref<HTMLElement>()
let reportTempChart: ECharts | null = null
let reportMicrowaveTempChart: ECharts | null = null
let reportMicrowavePowerChart: ECharts | null = null
let reportFlowChart: ECharts | null = null
let reportVolumeChart: ECharts | null = null

const FLOW_UNIT_LABELS: Record<string, string> = {
  ML_MIN: 'mL/min',
  UL_MIN: 'uL/min',
  L_MIN: 'L/min',
  RPM: 'RPM',
}

function flowUnitLabel(unit: string | undefined): string {
  return FLOW_UNIT_LABELS[unit || ''] || '单位未知/混合'
}

const VOLUME_UNIT_MAP: Record<string, string> = {
  ML_MIN: 'mL',
  UL_MIN: 'uL',
  L_MIN: 'L',
  RPM: '',
}

function volumeUnitLabel(flowUnit: string | undefined): string {
  return VOLUME_UNIT_MAP[flowUnit || ''] || ''
}

function flowYAxisName(sd: SensorData): string {
  const units = new Set<string>()
  for (const pdata of Object.values(sd.pumps)) {
    for (const chdata of Object.values(pdata)) {
      if (chdata.flow_unit) units.add(chdata.flow_unit)
    }
  }
  if (units.size === 1) {
    return `确认运行流量(${flowUnitLabel([...units][0])})`
  }
  return '确认运行流量'
}

function effectivePumpFlow(chdata: ChannelSensorData): TimePoint[] {
  return (chdata.flow_rate || []).map((point, index) => {
    const readOk = chdata.read_ok?.[index]
    const running = chdata.running?.[index]
    if (readOk?.v !== true || readOk.t !== point.t || running?.t !== point.t
      || typeof running.v !== 'boolean' || !FLOW_UNIT_LABELS[chdata.flow_unit || '']) {
      return { t: point.t, v: null }
    }
    if (running.v === false) {
      return { t: point.t, v: 0 }
    }
    return { t: point.t, v: Number.isFinite(point.v) ? point.v : null }
  })
}

function volumeYAxisName(sd: SensorData): string {
  const units = new Set<string>()
  for (const pdata of Object.values(sd.pumps)) {
    for (const chdata of Object.values(pdata)) {
      if (chdata.flow_unit) units.add(chdata.flow_unit)
    }
  }
  if (units.size === 1) {
    const vu = volumeUnitLabel([...units][0])
    return vu ? `估算累计体积(${vu})` : '估算累计体积（单位不支持）'
  }
  return '估算累计体积'
}

const hasSensorData = computed(() => {
  const sd = detailData.value?.sensor_data
  if (!sd) return false
  return hasHeaterData.value || hasMicrowaveData.value || hasMicrowavePowerCurrentData.value || hasPumpData.value
})

const hasHeaterData = computed(() => {
  const sd = detailData.value?.sensor_data
  if (!sd?.heaters) return false
  return Object.keys(sd.heaters).length > 0
})

const hasPumpData = computed(() => {
  const sd = detailData.value?.sensor_data
  if (!sd?.pumps) return false
  return Object.keys(sd.pumps).length > 0
})

const hasMicrowaveData = computed(() => {
  const sd = detailData.value?.sensor_data
  if (!sd?.microwaves) return false
  return Object.values(sd.microwaves).some(mdata => (mdata.material_temperature?.length || 0) > 0)
})

const hasMicrowavePowerCurrentData = computed(() => {
  const sd = detailData.value?.sensor_data
  if (!sd?.microwaves) return false
  return Object.values(sd.microwaves).some(mdata => (
    (mdata.power_percent?.length || 0) > 0 || (mdata.current?.length || 0) > 0
  ))
})

function disposeReportCharts() {
  reportTempChart?.dispose()
  reportMicrowaveTempChart?.dispose()
  reportMicrowavePowerChart?.dispose()
  reportFlowChart?.dispose()
  reportVolumeChart?.dispose()
  reportTempChart = null
  reportMicrowaveTempChart = null
  reportMicrowavePowerChart = null
  reportFlowChart = null
  reportVolumeChart = null
}

function renderReportCharts() {
  nextTick(() => {
    disposeReportCharts()
    const sd = detailData.value?.sensor_data
    if (!sd) return

    if (sd.heaters && Object.keys(sd.heaters).length > 0 && reportTempChartRef.value) {
      if (reportTempChart) reportTempChart.dispose()
      reportTempChart = init(reportTempChartRef.value)
      const series: LineSeriesOption[] = []
      const legend: string[] = []
      for (const [hid, hdata] of Object.entries(sd.heaters)) {
        if (hdata.pv?.length) {
          legend.push(`${hid} PV`)
          series.push({
            name: `${hid} PV`,
            type: 'line',
            data: hdata.pv.map((p: TimePoint) => [p.t, p.v]),
            smooth: true,
            showSymbol: false,
          })
        }
        if (hdata.sv?.length) {
          legend.push(`${hid} SV`)
          series.push({
            name: `${hid} SV`,
            type: 'line',
            data: hdata.sv.map((p: TimePoint) => [p.t, p.v]),
            lineStyle: { type: 'dashed' },
            showSymbol: false,
          })
        }
      }
      reportTempChart.setOption({
        tooltip: { trigger: 'axis', formatter: (params: any) => {
          const t = params[0]?.data?.[0]
          let s = `时间: ${t}s<br/>`
          for (const p of params) {
            s += `${p.seriesName}: ${p.data[1]?.toFixed(1)}°C<br/>`
          }
          return s
        }},
        legend: { data: legend, top: 0 },
        grid: { left: 60, right: 20, top: 30, bottom: 30 },
        xAxis: { type: 'value', name: '时间(s)' },
        yAxis: { type: 'value', name: '温度(°C)' },
        series,
      })
    }

    if (sd.microwaves && Object.keys(sd.microwaves).length > 0 && reportMicrowaveTempChartRef.value) {
      if (reportMicrowaveTempChart) reportMicrowaveTempChart.dispose()
      reportMicrowaveTempChart = init(reportMicrowaveTempChartRef.value)
      const series: LineSeriesOption[] = []
      const legend: string[] = []
      for (const [mid, mdata] of Object.entries(sd.microwaves)) {
        if (mdata.material_temperature?.length) {
          legend.push(`${mid} 物料温度`)
          series.push({
            name: `${mid} 物料温度`,
            type: 'line',
            data: mdata.material_temperature.map((p: TimePoint) => [p.t, p.v]),
            smooth: true,
            showSymbol: false,
          })
        }
      }
      if (series.length > 0) {
        reportMicrowaveTempChart.setOption({
          tooltip: { trigger: 'axis', formatter: (params: any) => {
            const t = params[0]?.data?.[0]
            let s = `时间: ${t}s<br/>`
            for (const p of params) {
              s += `${p.seriesName}: ${p.data[1]?.toFixed(1)}°C<br/>`
            }
            return s
          }},
          legend: { data: legend, top: 0 },
          grid: { left: 60, right: 20, top: 30, bottom: 30 },
          xAxis: { type: 'value', name: '时间(s)' },
          yAxis: { type: 'value', name: '温度(°C)' },
          series,
        })
      }
    }

    if (sd.microwaves && Object.keys(sd.microwaves).length > 0 && reportMicrowavePowerChartRef.value) {
      if (reportMicrowavePowerChart) reportMicrowavePowerChart.dispose()
      reportMicrowavePowerChart = init(reportMicrowavePowerChartRef.value)
      const series: LineSeriesOption[] = []
      const legend: string[] = []
      for (const [mid, mdata] of Object.entries(sd.microwaves)) {
        if (mdata.power_percent?.length) {
          legend.push(mid + ' 功率')
          series.push({
            name: mid + ' 功率',
            type: 'line',
            data: mdata.power_percent.map((p: TimePoint) => [p.t, p.v]),
            smooth: true,
            showSymbol: false,
          })
        }
        if (mdata.current?.length) {
          legend.push(mid + ' 电流')
          series.push({
            name: mid + ' 电流',
            type: 'line',
            data: mdata.current.map((p: TimePoint) => [p.t, p.v]),
            smooth: true,
            showSymbol: false,
            lineStyle: { type: 'dashed' },
          })
        }
      }
      if (series.length > 0) {
        reportMicrowavePowerChart.setOption({
          tooltip: { trigger: 'axis', formatter: (params: any) => {
            const t = params[0]?.data?.[0]
            let s = '时间: ' + t + 's<br/>'
            for (const p of params) {
              const unit = String(p.seriesName).includes('功率') ? '%' : 'A'
              s += p.seriesName + ': ' + p.data[1]?.toFixed(2) + unit + '<br/>'
            }
            return s
          }},
          legend: { data: legend, top: 0 },
          grid: { left: 60, right: 20, top: 30, bottom: 30 },
          xAxis: { type: 'value', name: '时间(s)' },
          yAxis: { type: 'value', name: '功率(%) / 电流(A)' },
          series,
        })
      }
    }

    if (sd.pumps && Object.keys(sd.pumps).length > 0 && reportFlowChartRef.value) {
      reportFlowChart = init(reportFlowChartRef.value)
      const series: LineSeriesOption[] = []
      const legend: string[] = []
      const colors = ['#409eff', '#67c23a', '#e6a23c', '#f56c6c']
      for (const [pid, pdata] of Object.entries(sd.pumps)) {
        for (const [chid, chdata] of Object.entries(pdata)) {
          if (chdata.flow_rate?.length) {
            const name = `${pid} CH${chid}`
            legend.push(name)
            const colorIdx = (parseInt(chid) - 1) % colors.length
            series.push({
              name,
              type: 'line',
              data: effectivePumpFlow(chdata).map((p: TimePoint) => [p.t, p.v]),
              smooth: true,
              showSymbol: false,
              lineStyle: { color: colors[colorIdx] },
              itemStyle: { color: colors[colorIdx] },
              areaStyle: { opacity: 0.1 },
            })
          }
        }
      }
      reportFlowChart.setOption({
        tooltip: { trigger: 'axis', formatter: (params: any) => {
          const t = params[0]?.data?.[0]
          let s = `时间: ${t}s<br/>`
          for (const p of params) {
            s += `${p.seriesName}: ${p.data[1]?.toFixed(2) ?? '未知'}<br/>`
          }
          return s
        }},
        legend: { data: legend, top: 0 },
        grid: { left: 60, right: 20, top: 30, bottom: 30 },
        xAxis: { type: 'value', name: '时间(s)' },
        yAxis: { type: 'value', name: flowYAxisName(sd) },
        series,
      })
    }

    if (sd.pumps && Object.keys(sd.pumps).length > 0 && reportVolumeChartRef.value) {
      if (reportVolumeChart) reportVolumeChart.dispose()
      reportVolumeChart = init(reportVolumeChartRef.value)
      const series: LineSeriesOption[] = []
      const legend: string[] = []
      const colors = ['#409eff', '#67c23a', '#e6a23c', '#f56c6c']
      const channelVolumeUnits: Record<string, string> = {}
      for (const [pid, pdata] of Object.entries(sd.pumps)) {
        for (const [chid, chdata] of Object.entries(pdata)) {
          if (chdata.flow_rate?.length) {
            const name = `${pid} CH${chid}`
            legend.push(name)
            const colorIdx = (parseInt(chid) - 1) % colors.length
            channelVolumeUnits[name] = volumeUnitLabel(chdata.flow_unit)
            const cumulative: [number, number | null][] = []
            let vol = 0.0
            let known = !!channelVolumeUnits[name]
            const flowPoints = effectivePumpFlow(chdata)
            for (let i = 0; i < flowPoints.length; i++) {
              const cur = flowPoints[i]
              known = known && cur.v !== null && Number.isFinite(cur.t)
              if (i > 0 && known) {
                const prev = flowPoints[i - 1]
                const dt = (cur.t - prev.t) / 60.0
                known = dt >= 0
                const avgRate = (prev.v! + cur.v!) / 2.0
                vol += avgRate * dt
              }
              cumulative.push([cur.t, known ? parseFloat(vol.toFixed(4)) : null])
            }
            series.push({
              name,
              type: 'line',
              data: cumulative,
              smooth: true,
              showSymbol: false,
              lineStyle: { color: colors[colorIdx] },
              itemStyle: { color: colors[colorIdx] },
              areaStyle: { opacity: 0.08 },
            })
          }
        }
      }
      reportVolumeChart.setOption({
        tooltip: { trigger: 'axis', formatter: (params: any) => {
          const t = params[0]?.data?.[0]
          let s = `时间: ${t}s<br/>`
          for (const p of params) {
            const vu = channelVolumeUnits[p.seriesName] || ''
            const unitStr = vu ? ` ${vu}` : ''
            s += `${p.seriesName}: ${p.data[1]?.toFixed(2) ?? '未知'}${unitStr}<br/>`
          }
          return s
        }},
        legend: { data: legend, top: 0 },
        grid: { left: 60, right: 20, top: 30, bottom: 30 },
        xAxis: { type: 'value', name: '时间(s)' },
        yAxis: { type: 'value', name: volumeYAxisName(sd) },
        series,
      })
    }
  })
}

function statusTagType(status: string): string {
  const map: Record<string, string> = {
    completed: 'success', failed: 'danger', stopped: 'warning',
    running: 'primary', paused: 'warning',
  }
  return map[status] || 'info'
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    completed: '已完成', failed: '失败', stopped: '已停止',
    running: '运行中', paused: '已暂停',
  }
  return map[status] || status
}

function formatTime(iso: string): string {
  if (!iso) return '-'
  try {
    const d = new Date(iso)
    return d.toLocaleString('zh-CN', { hour12: false })
  } catch {
    return iso
  }
}

function handleSelectionChange(selection: RunData[]) {
  selectedRuns.value = selection
}

function handleRowClick(row: RunData, column: any) {
  if (column?.type === 'selection') return
  showDetail(row)
}

function downloadTextFile(content: string, filename: string, type = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function exportRunText(data: RunData): string {
  const lines: string[] = []
  lines.push(`实验记录: ${data.experiment_name}`)
  lines.push(`Run ID: ${data.run_id}`)
  lines.push(`状态: ${statusLabel(data.status)}`)
  lines.push(`开始: ${formatTime(data.started_at)}`)
  lines.push(`结束: ${formatTime(data.finished_at)}`)
  lines.push(`总耗时: ${data.total_duration?.toFixed(1)}s`)
  lines.push(`步骤: 完成 ${data.completed_steps} / 失败 ${data.failed_steps} / 共 ${data.total_steps}`)
  lines.push('')
  lines.push('--- 步骤详情 ---')
  for (const step of data.steps || []) {
    lines.push(`[${step.step_index + 1}] ${step.step_id} | ${step.action_type} | ${statusLabel(step.status)} | 耗时: ${step.duration?.toFixed(1) || '-'}s${step.error ? ' | 错误: ' + step.error : ''}`)
  }
  for (const step of data.steps || []) {
    if (step.device_result) lines.push(`设备步骤 ${step.step_id}: ${JSON.stringify(step.device_result)}`)
  }
  if (data.sensor_data?.valves) lines.push(`三通阀状态（继电器读回）: ${JSON.stringify(data.sensor_data.valves)}`)
  if (data.sensor_data?.syringe_pumps) lines.push(`注射泵采样（理论体积）: ${JSON.stringify(data.sensor_data.syringe_pumps)}`)
  return lines.join('\n')
}

async function loadRuns() {
  const sequence=++historySequence, filter=batchFilter.value
  loading.value = true;historyError.value=''
  try {
    const res = await axios.get('/api/experiments/history/runs', { params: filter ? { batch_id: filter } : {} })
    let data=res.data
    if(filter){
      const {data:batch}=await axios.get(`/api/guided/${encodeURIComponent(filter)}`)
      const ids=batchRunIds(batch,data)
      const missing=ids.filter(id=>!data.some((r:RunData)=>r.run_id===id))
      if(sequence!==historySequence)return
      if(missing.length)historyError.value='缺失记录：'+missing.join('、')
      data=data.filter((r:RunData)=>ids.includes(r.run_id))
    }
    if(sequence===historySequence)runs.value = data
  } catch (e: any) {
    if(sequence===historySequence){runs.value=[];historyError.value=`加载历史记录失败：${e.response?.data?.detail || e.message}`}
  } finally {
    if(sequence===historySequence)loading.value = false
  }
}

async function deleteBatch(batchId: string) {
  const generation = historySequence
  try {
    await ElMessageBox.confirm(`将删除批次 ${batchId} 的全部预充、实验组、样品记录、参数快照和图表；实验自动化中的对应批次也会删除。此操作不可恢复。`, '删除整批实验', { type: 'warning', confirmButtonText: '删除整批', cancelButtonText: '取消' })
  } catch { return }
  if (!componentActive || generation !== historySequence || batchFilter.value !== batchId && batchFilter.value) return
  deleting.value = true
  try {
    await axios.delete(`/api/guided/${encodeURIComponent(batchId)}`)
    selectedRuns.value = []
    detailSequence++
    detailVisible.value = false
    detailData.value = null
    ElMessage.success(`批次 ${batchId} 已从两处历史删除`)
    if (batchFilter.value === batchId) await router.replace('/history')
    else await loadRuns()
  } catch (e: any) { ElMessage.error(e.response?.data?.detail || '整批删除失败，请刷新后重试') }
  finally { deleting.value = false }
}

async function showDetail(row: RunData) {
  const runId = row.run_id
  const token = ++detailSequence
  detailVisible.value = true
  detailLoading.value = true
  detailError.value = ''
  detailData.value = null
  detailTitle.value = `记录详情 - ${runId}`
  disposeReportCharts()
  try {
    const res = await axios.get(`/api/experiments/history/runs/${encodeURIComponent(runId)}`)
    if (!componentActive || token !== detailSequence || !detailVisible.value) return
    if (res.data?.run_id !== runId) throw new Error(`详情记录编号不一致：请求 ${runId}，收到 ${res.data?.run_id || '未知'}`)
    detailData.value = res.data
    detailTitle.value = `${res.data.experiment_name} - ${runId}`
    renderReportCharts()
  } catch (e: any) {
    if (componentActive && token === detailSequence && detailVisible.value) {
      detailData.value = null
      detailError.value = `加载详情失败：${e.response?.data?.detail || e.message}`
    }
  } finally {
    if (token === detailSequence) detailLoading.value = false
  }
}

function exportRunLog() {
  if (!detailData.value) return
  downloadTextFile(exportRunText(detailData.value), `experiment_${detailData.value.run_id}.txt`)
}

async function exportSelectedRuns() {
  if (selectedRuns.value.length === 0 || exporting.value) return
  exporting.value = true
  try {
    const details = await Promise.all(
      selectedRuns.value.map(row => axios.get(`/api/experiments/history/runs/${row.run_id}`).then(res => res.data)),
    )
    const exportedAt = new Date().toISOString()
    const content = JSON.stringify({
      exported_at: exportedAt,
      count: details.length,
      runs: details,
    }, null, 2)
    const filenameTime = exportedAt.replace(/[:.]/g, '-')
    downloadTextFile(content, `experiment_runs_${filenameTime}.json`, 'application/json;charset=utf-8')
    ElMessage.success(`已导出 ${details.length} 条记录`)
  } catch (e: any) {
    ElMessage.error(`导出失败: ${e.response?.data?.detail || e.message}`)
  } finally {
    exporting.value = false
  }
}

async function deleteRun(row: RunData) {
  if (deleting.value) return
  const runId = row.run_id
  const generation = historySequence
  try {
    await ElMessageBox.confirm(
      `确定要删除实验记录 "${row.experiment_name}" (${runId}) 吗？`,
      '确认删除',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    )
  } catch { return }
  if (!componentActive || generation !== historySequence || !runs.value.some(item => item.run_id === runId)) return

  deleting.value = true
  try {
    await axios.delete(`/api/experiments/history/runs/${encodeURIComponent(runId)}`)
    ElMessage.success(`已删除记录 ${runId}`)
    selectedRuns.value = selectedRuns.value.filter(item => item.run_id !== runId)
    await loadRuns()
  } catch (e: any) {
    ElMessage.error(`删除失败：${e.response?.data?.detail || e.message}`)
  } finally {
    deleting.value = false
  }
}

async function deleteSelectedRuns() {
  if (selectedRuns.value.length === 0 || deleting.value) return
  const selected = [...selectedRuns.value]
  const generation = historySequence
  const selectedIds = selected.map(row => row.run_id).sort().join('\n')
  try {
    await ElMessageBox.confirm(
      `确定要删除选中的 ${selected.length} 条实验历史记录吗？此操作不可恢复！`,
      '确认批量删除',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    )
  } catch { return }

  if (!componentActive || generation !== historySequence || selectedRuns.value.map(row => row.run_id).sort().join('\n') !== selectedIds) return
  deleting.value = true
  try {
    const results = await Promise.allSettled(
      selected.map(row => axios.delete('/api/experiments/history/runs/' + encodeURIComponent(row.run_id)).then(() => row.run_id)),
    )
    const deletedIds = new Set(
      results
        .filter((result): result is PromiseFulfilledResult<string> => result.status === 'fulfilled')
        .map(result => result.value),
    )
    if (detailData.value && deletedIds.has(detailData.value.run_id)) {
      detailVisible.value = false
      detailData.value = null
    }
    selectedRuns.value = selectedRuns.value.filter(row => !deletedIds.has(row.run_id))
    const failedCount = selected.length - deletedIds.size
    if (failedCount === 0) {
      ElMessage.success('已删除 ' + deletedIds.size + ' 条记录')
    } else {
      ElMessage.warning('已删除 ' + deletedIds.size + ' 条记录，' + failedCount + ' 条删除失败')
    }
    await loadRuns()
  } catch (e: any) {
    ElMessage.error(`批量删除失败: ${e.response?.data?.detail || e.message}`)
    await loadRuns()
  } finally {
    deleting.value = false
  }
}

async function deleteFromDetail() {
  if (!detailData.value || deleting.value) return
  const runId = detailData.value.run_id
  const token = detailSequence
  try {
    await ElMessageBox.confirm(
      `确定要删除此实验记录 (${runId}) 吗？`,
      '确认删除',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    )
  } catch { return }
  if (!componentActive || token !== detailSequence || !detailVisible.value || detailData.value?.run_id !== runId) return

  deleting.value = true
  try {
    await axios.delete(`/api/experiments/history/runs/${encodeURIComponent(runId)}`)
    detailVisible.value = false
    selectedRuns.value = selectedRuns.value.filter(item => item.run_id !== runId)
    ElMessage.success(`已删除记录 ${runId}`)
    await loadRuns()
  } catch (e: any) {
    ElMessage.error(`删除失败：${e.response?.data?.detail || e.message}`)
  } finally {
    deleting.value = false
  }
}

async function deleteAll() {
  if (deleting.value || batchFilter.value) return
  const generation = historySequence
  try {
    await ElMessageBox.confirm(
      '确定要清空所有实验历史及实验自动化中的批次档案、样品记录、参数快照和图表吗？此操作不可恢复！',
      '确认清空',
      { confirmButtonText: '清空', cancelButtonText: '取消', type: 'warning' },
    )
  } catch { return }

  if (!componentActive || generation !== historySequence || batchFilter.value) return
  deleting.value = true
  try {
    await axios.delete('/api/experiments/history/runs')
    ElMessage.success('已清空全部记录')
    selectedRuns.value = []
    detailVisible.value = false
    detailData.value = null
    loadRuns()
  } catch (e: any) {
    ElMessage.error(`清空失败: ${e.response?.data?.detail || e.message}`)
  } finally {
    deleting.value = false
  }
}

onMounted(() => {
  componentActive=true
  loadRuns()
  window.addEventListener('resize', resizeHistoryTable)
  historyHeaderObserver = new ResizeObserver(resizeHistoryTable)
  if (historyHeaderRef.value) historyHeaderObserver.observe(historyHeaderRef.value)
})

onUnmounted(() => {
  componentActive=false
  historySequence++
  detailSequence++
  window.removeEventListener('resize', resizeHistoryTable)
  historyHeaderObserver?.disconnect()
  detailVisible.value = false
  disposeReportCharts()
})
</script>

<style scoped>
.history-page { padding: 20px; }
.card-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.card-header > div { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.card-header :deep(.el-button + .el-button) { margin-left: 0; }
.selection-count { color: #606266; font-size: 13px; margin-right: 8px; }
.empty-state { text-align: center; padding: 40px; color: #909399; }
.history-page :deep(.el-dialog__body) { min-width: 0; overflow-x: auto; }
.history-page :deep(.el-descriptions__content), .history-page :deep(.el-table .cell) { overflow-wrap: anywhere; word-break: break-word; }
@media (max-width: 760px) { .history-page { padding: 10px; } .history-page :deep(.el-descriptions) { --el-descriptions-table-border: 1px solid var(--el-border-color-lighter); } .history-page :deep(.el-descriptions__label), .history-page :deep(.el-descriptions__content) { display: block; width: 100%; } }
</style>
