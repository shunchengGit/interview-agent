/**
 * Canned model replies. The mock picks one by matching words in the last user message, so the client
 * shows answers that fit the question being demoed. Not a model: anything unknown gets a generic reply.
 */

export interface Canned {
  match: RegExp
  reply: string
}

export const ANSWERS: Canned[] = [
  {
    match: /自我介绍|介绍一下你自己|introduce yourself/i,
    reply: "**我是一名有 5 年经验的后端工程师，主要做高并发交易系统，最近负责订单中台的稳定性和性能优化。**\n\n- 主导订单服务从单体拆分为微服务\n- 把下单接口 P99 从 480ms 优化到 120ms\n- 熟悉 Go、Redis、Kafka，和岗位要求匹配"
  },
  {
    match: /缓存击穿|缓存穿透|缓存雪崩|redis/i,
    reply: "**热点 key 用互斥锁重建缓存，同时设置逻辑过期，避免大量请求同时打到数据库。**\n\n- 重建时用 SETNX 加锁，其余请求先返回旧值\n- 大促前把热点商品提前预热进缓存\n- 配合限流保护数据库"
  },
  {
    match: /订单号|全局唯一|趋势递增|分布式 ?id|雪花/i,
    reply: "**我会用类雪花算法：时间戳 + 机器号 + 序列号，本地生成，不依赖数据库，天然趋势递增。**\n\n- 64 位：41 位时间戳、10 位机器 ID、12 位序列号\n- 机器 ID 在服务启动时分配\n- 处理时钟回拨，避免重复 ID"
  },
  {
    match: /有什么(想)?问|问我的吗|any questions/i,
    reply: "**想了解一下，这个岗位入职后前三个月最需要解决的问题是什么？**\n\n- 团队目前的系统规模和技术栈\n- 这个岗位的考核方式\n- 团队的协作和发布节奏"
  },
  {
    match: /秒杀|高并发/i,
    reply: "**核心是层层削峰：前端限流、网关排队、Redis 预扣库存、异步下单。**\n\n- 库存用 Redis Lua 脚本原子扣减\n- 下单请求写入 Kafka，消费端异步落库\n- 结果通过轮询或推送告知用户"
  }
]

/** What the screenshot mock "sees" on screen. */
export const VISION_REPLY =
  "**屏幕上是 LeetCode 146. LRU 缓存。用哈希表加双向链表：哈希表负责 O(1) 查找，链表维护访问顺序，满了从表尾淘汰。**\n\n" +
  "```go\ntype LRUCache struct {\n    cap   int\n    items map[int]*list.Element\n    order *list.List\n}\n\n" +
  "func (c *LRUCache) Get(key int) int {\n    if e, ok := c.items[key]; ok {\n        c.order.MoveToFront(e)\n        return e.Value.(*entry).val\n    }\n    return -1\n}\n```\n\n" +
  "- get、put 都是 O(1)，空间 O(capacity)\n- 并发场景加互斥锁，或按 key 分段加锁"

export const GENERIC_REPLY =
  "**这个问题我会先讲思路，再结合一个做过的项目说明。**\n\n- 先确认需求和约束\n- 说出两种方案并比较取舍\n- 举一个落地过的例子"

/** Small talk and statements: the "auto" task answers these with SKIP_TOKEN. */
export const SMALL_TALK = /^(好的|嗯|对|是的|谢谢|好|ok|okay|没问题|明白)[。！!.\s]*$|能听到吗|听得到吗|稍等|我先介绍一下/i

export function pickAnswer(text: string): string {
  return ANSWERS.find((a) => a.match.test(text))?.reply ?? GENERIC_REPLY
}
