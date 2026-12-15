export type TriggerKind = 'webhook' | 'cron' | 'email_in' | 'rss' | 'poll'
export type ActionKind = 'email' | 'http' | 'slack' | 'discord' | 'telegram' | 'webhook_out'
export type StepKind = TriggerKind | ActionKind

export type Config = Record<string, string>

export interface Step {
  id: string
  kind: StepKind
  name: string
  config: Config
  x: number
  y: number
}

export interface Edge {
  id: string
  from: string
  to: string
}

export interface Pipeline {
  id: string
  name: string
  enabled: boolean
  steps: Step[]
  edges: Edge[]
  createdAt: number
  updatedAt: number
}

export type StepStatus = 'queued' | 'running' | 'success' | 'failed' | 'skipped'
export type RunStatus = 'running' | 'success' | 'failed'

export interface LogLine {
  /** ms from run start */
  at: number
  level: 'info' | 'warn' | 'error'
  text: string
}

export interface StepRun {
  stepId: string
  name: string
  kind: StepKind
  status: Exclude<StepStatus, 'queued' | 'running'>
  /** ms from run start; null when skipped */
  start: number | null
  end: number | null
  attempts: number
  logs: LogLine[]
}

export interface Run {
  id: string
  pipelineId: string
  pipelineName: string
  trigger: TriggerKind
  startedAt: number
  /** Total length of the run in ms */
  duration: number
  outcome: Exclude<RunStatus, 'running'>
  steps: StepRun[]
}

export interface Plan {
  name: string
  limits: { pipelines: number; runsPerMonth: number; stepsPerPipeline: number; logRetentionDays: number }
}
