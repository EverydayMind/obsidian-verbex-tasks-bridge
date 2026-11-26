import { App, Plugin, PluginSettingTab, Setting, getLanguage } from 'obsidian'
import { hostSupport, pickLocale, tasksStatus } from '../provider/hostSupport'
import { agentSkillNames } from '../provider/agentSkills'
import { unavailableReason } from '../provider/availability'
import { TOOL_NAMES } from '../provider/protocol'

type Text = { ko: string; en: string }
const T = {
  host: { ko: 'Verbex 지원', en: 'Verbex support' } as Text,
  hostYes: { ko: '예: Verbex가 host-capabilities-v1을 알립니다.', en: 'Yes: Verbex advertises host-capabilities-v1.' } as Text,
  hostNo: {
    ko: '아니요: Verbex가 없거나 업데이트가 필요합니다. 이 상태에서는 도구가 노출되지 않습니다.',
    en: 'No: Verbex is missing or needs an update. No tools are exposed in this state.',
  } as Text,
  tasks: { ko: 'Tasks', en: 'Tasks' } as Text,
  tOff: { ko: '꺼짐: 설정의 커뮤니티 플러그인에서 켜십시오.', en: 'Not enabled: turn it on in Settings → Community plugins.' } as Text,
  tOn: { ko: '켜짐', en: 'Enabled' } as Text,
  tNoApi: { ko: '켜짐, 그러나 필요한 API가 없습니다. Tasks를 업데이트하십시오.', en: 'Enabled, but the API it needs is missing. Update Tasks.' } as Text,
  toolOk: { ko: '사용 가능', en: 'Available' } as Text,
  toolNo: { ko: '지금 쓸 수 없음: ', en: 'Not available right now: ' } as Text,
  skills: { ko: 'Verbex에 제공하는 Skill', en: 'Skills offered to Verbex' } as Text,
  note: {
    ko: '작업 완료(반복 포함) 결과 줄만 계산합니다. 파일은 쓰지 않으며, 반영은 Verbex의 승인을 거친 편집으로만 이루어집니다.',
    en: 'Only computes the result line(s) of checking off a task, including recurrence. It never writes a file; applying the result goes through an edit that Verbex asks you to approve.',
  } as Text,
}

export class BridgeSettingTab extends PluginSettingTab {
  constructor(app: App, plugin: Plugin) {
    super(app, plugin)
  }

  override display(): void {
    const { containerEl } = this
    containerEl.empty()
    let locale: 'ko' | 'en' = 'en'
    try {
      locale = pickLocale(getLanguage())
    } catch {
      /* default */
    }
    const t = (text: Text) => text[locale]
    containerEl.createEl('p', { text: t(T.note) })
    new Setting(containerEl).setName(t(T.host)).setDesc(hostSupport(this.app) === 'supported' ? t(T.hostYes) : t(T.hostNo))
    const status = tasksStatus(this.app)
    const version = status.state === 'missing' || !status.version ? '' : ` ${status.version}`
    new Setting(containerEl)
      .setName(t(T.tasks))
      .setDesc(status.state === 'missing' ? t(T.tOff) : `${status.state === 'ready' ? t(T.tOn) : t(T.tNoApi)}${version}`)
    for (const tool of TOOL_NAMES) {
      const reason = unavailableReason(tool, status, locale)
      new Setting(containerEl).setName(tool).setDesc(reason ? `${t(T.toolNo)}${reason}` : t(T.toolOk))
    }
    new Setting(containerEl).setName(t(T.skills)).setDesc(agentSkillNames(locale).join(', ') || '-')
  }
}
