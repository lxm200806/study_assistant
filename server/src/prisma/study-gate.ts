type Waiter = { resource?: string; exclusive: boolean; start: () => void }

/**
 * 只控制学习写事务的重叠，不替代数据库隔离。等候期间不持有连接。
 * - 同一学生的写事务在进程内串行，避免真实冲突；
 * - 多次冲突的重试独占执行，避免长事务被反复挤掉；
 * - 平时只限制总并发，给只读请求留连接。
 */
export class StudyGate {
  private readonly queue: Waiter[] = []
  private readonly resources = new Set<string>()
  private exclusive = false
  running = 0

  constructor(readonly limit: number) {}

  get waiting() {
    return this.queue.length
  }

  enter(resource?: string, exclusive = false): Promise<void> {
    return new Promise(resolve => {
      const waiter: Waiter = {
        resource, exclusive,
        start: () => {
          this.running++
          if (exclusive) this.exclusive = true
          if (resource) this.resources.add(resource)
          resolve()
        }
      }
      if (exclusive) this.queue.unshift(waiter)
      else this.queue.push(waiter)
      this.pump()
    })
  }

  leave(resource?: string) {
    this.running--
    this.exclusive = false
    if (resource) this.resources.delete(resource)
    this.pump()
  }

  private pump() {
    for (let i = 0; i < this.queue.length && !this.exclusive && this.running < this.limit;) {
      const waiter = this.queue[i]
      if (waiter.exclusive && this.running > 0) return
      if (waiter.resource && this.resources.has(waiter.resource)) {
        i++
        continue
      }
      this.queue.splice(i, 1)
      waiter.start()
    }
  }
}

// Keep a small reserve for read requests. Tune together with DB_POOL_CONNECTION_LIMIT.
const poolLimit = Math.max(2, Number(process.env.DB_POOL_CONNECTION_LIMIT ?? 10))
const readReserve = Math.max(1, Number(process.env.DB_POOL_READ_RESERVE ?? 2))
export const studyGate = new StudyGate(Math.max(1, poolLimit - readReserve))
