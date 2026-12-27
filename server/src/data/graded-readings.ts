/** 「能读懂多少」内置的原创分级短文（自己编写，不取自任何教材或书籍）。 */
export interface GradedReading {
  id: string
  level: '小学' | '初中' | '高中' | '四级'
  title: string
  body: string
}

export const GRADED_READINGS: GradedReading[] = [
  {
    id: 'primary-my-day',
    level: '小学',
    title: 'My Sunday',
    body: 'I get up at eight on Sunday. I eat bread and drink milk. Then I play with my dog in the park. The dog likes to run. In the afternoon I read a book about animals. I like pandas best. At night my mother and I cook dinner together. It is a happy day.'
  },
  {
    id: 'primary-school-garden',
    level: '小学',
    title: 'The School Garden',
    body: 'Our school has a small garden. There are red flowers and green trees. Every Monday we water the plants. My friend Ben finds a little frog near the pool. We do not touch it. We just look at it and draw a picture. Our teacher says we should be kind to animals.'
  },
  {
    id: 'middle-robot',
    level: '初中',
    title: 'A Robot at Home',
    body: 'Last month my family bought a small robot. It cleans the floor while we are at school, and it can remind my grandfather to take his medicine. At first he did not trust it. He thought a machine could never understand people. But one evening he fell in the kitchen, and the robot called my mother at once. Since then he has called it his little helper.'
  },
  {
    id: 'middle-river',
    level: '初中',
    title: 'Cleaning the River',
    body: 'The river near our town used to be full of rubbish. Nobody wanted to walk there because it smelled terrible. Two years ago a group of students decided to change it. Every weekend they collected plastic bottles and old bags. Soon their parents joined them. Today fish have returned, and people often have picnics on the grass beside the water.'
  },
  {
    id: 'high-sleep',
    level: '高中',
    title: 'Why Sleep Matters',
    body: 'Many students believe that staying up late to review is the best way to prepare for an exam. Research suggests the opposite. While we sleep, the brain sorts through the information gathered during the day and strengthens the memories that are worth keeping. A tired student may recall facts more slowly and make careless mistakes. A regular bedtime, therefore, is not a waste of study time but an essential part of it.'
  },
  {
    id: 'high-city-trees',
    level: '高中',
    title: 'Trees in the City',
    body: 'As cities expand, green space is often the first thing to disappear. Yet urban trees offer benefits that are easy to overlook. They lower temperatures in summer, absorb pollution from traffic and reduce the risk of flooding after heavy rain. Some studies even indicate that patients recover faster when they can see trees from their windows. Protecting them is far cheaper than replacing what they provide.'
  },
  {
    id: 'cet-attention',
    level: '四级',
    title: 'The Cost of Constant Notifications',
    body: 'Modern devices are designed to capture our attention, and they are remarkably effective at it. Each notification interrupts whatever we are doing, and returning to a demanding task can take considerably longer than we assume. Researchers argue that the problem is not technology itself but the expectation that we should respond immediately. Setting aside periods without interruption allows people to concentrate deeply, which in turn improves both the quality of their work and their sense of satisfaction.'
  },
  {
    id: 'cet-language',
    level: '四级',
    title: 'Learning a Language as an Adult',
    body: 'It is commonly assumed that adults have lost the ability to acquire a new language efficiently. The evidence is more encouraging. Although children usually achieve a more natural pronunciation, adults can draw on their existing knowledge to grasp grammatical patterns quickly. What often holds them back is limited exposure and a reluctance to make mistakes. Those who practise consistently and seek genuine conversations tend to make steady and substantial progress.'
  }
]
