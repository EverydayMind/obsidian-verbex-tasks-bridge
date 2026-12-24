---
name: Obsidian Tasks 사용법
description: 할 일을 완료 처리할 때(반복 작업이면 다음 회차까지)와 Tasks 쿼리, 태스크 표기법, 반복 일정, 필터·정렬·그룹핑을 돕습니다.
trigger_keywords: [tasks, 태스크, 할일, 할 일 목록, 체크박스, 반복 일정, 반복 작업, 마감일, 완료 처리, 완료 표시, 완료했]
applies_to: [markdown]
preferred-tools:
  - plg__verbex-tasks-bridge__toggle_done
  - plg__verbex-tasks-bridge__check_note_queries
required-plugins: [verbex-tasks-bridge, obsidian-tasks-plugin]
---

사용자가 Tasks 플러그인 쿼리 작성, 태스크 표기법, 반복 일정, 필터·정렬·그룹핑에 관해 질문할 때 이 스킬을 적용하십시오.

## Tasks 개요

Tasks는 옵시디언 전체 볼트에 걸친 체크박스(`- [ ]`)를 수집·필터링·표시하는 플러그인입니다. 태스크 텍스트에 이모지 기반 날짜·우선순위·반복 정보를 추가하고, 코드 블록 쿼리로 동적 태스크 목록을 렌더링합니다.

## 태스크 표기법

```markdown
- [ ] 태스크 제목 🔺 📅 2026-06-30 🔁 every week ⏳ 2026-06-18 ✅ 2026-06-15
```

| 이모지 | 의미 | 예시 |
|--------|------|------|
| 🔺 | 긴급(Highest) 우선순위 | |
| ⏫ | 높음(High) | |
| 🔼 | 중간(Medium) | |
| 🔽 | 낮음(Low) | |
| ⏬ | 최저(Lowest) | |
| 📅 | 마감일 (due) | `📅 2026-06-30` |
| ⏳ | 예정일 (scheduled) | `⏳ 2026-06-18` |
| 🛫 | 시작일 (start) | `🛫 2026-06-15` |
| 🔁 | 반복 (recurrence) | `🔁 every week` |
| ✅ | 완료일 (done) | `✅ 2026-06-15` |
| ❌ | 취소일 (cancelled) | `❌ 2026-06-15` |
| 🆔 | 태스크 ID | `🆔 abc123` |
| ⛔ | 의존 ID | `⛔ abc123` |

## 태스크 상태 기호

아래는 흔한 설정의 예시다. Tasks에서는 상태 기호와 유형을 사용자가 바꿀 수 있으므로 실제 볼트의 설정과 원문을 확인한다.

| 기호 | 의미 |
|------|------|
| `- [ ]` | 미완료 |
| `- [x]` | 완료 |
| `- [-]` | 취소 |
| `- [/]` | 진행중 |
| `- [>]` | 이월(Forwarded) |

## 반복 표현식 (`🔁`)

| 표현 | 의미 |
|------|------|
| `every day` | 매일 |
| `every week` | 매주 (같은 요일) |
| `every month` | 매월 (같은 날짜) |
| `every year` | 매년 |
| `every 2 weeks` | 격주 |
| `every weekday` | 평일마다 |
| `every monday` | 매주 월요일 |
| `every month on the 1st` | 매월 1일 |
| `when done` | 완료 후 N 기간 (예: `every week when done`) |

## Tasks 쿼리 코드 블록

````markdown
```tasks
필터 조건
정렬
그룹핑
표시 설정
```
````

## 주요 필터

### 날짜 필터

```
due today
due before today
due after 2026-06-30
due this week
no due date
has due date
scheduled today
scheduled before today
starts today or before
done today
```

### 상태 필터

```
not done
done
is cancelled
```

### 우선순위 필터

```
priority is highest
priority is high
priority is medium
priority is low or lowest
priority is not none
```

### 텍스트·경로 필터

```
description includes 키워드
description does not include 키워드
path includes Projects/
path does not include Archive
filename includes 회의록
tag includes #중요
tags do not include #완료
heading includes 오늘의 목표
```

### 날짜 범위

```
due date is before 2026-07-01
due date is on or after 2026-06-01
due date is between 2026-06-01 and 2026-06-30
```

## 정렬 (`sort by`)

```
sort by due
sort by priority
sort by scheduled
sort by done
sort by path
sort by description
sort by created reverse
```

복합 정렬: 여러 줄로 나열하면 순서대로 적용됩니다.

```
sort by priority reverse
sort by due
sort by description
```

## 그룹핑 (`group by`)

```
group by due
group by priority
group by path
group by folder
group by filename
group by heading
group by status
group by tags
group by recurrence
```

`owner` 또는 담당자 그룹은 없다. `group by function`은 JavaScript이며 기본적으로 꺼져 있다. Dataview가 켜져 있으면 태스크 텍스트에 링크된 사람별로 묶을 때 Dataview `TASK … WHERE !completed GROUP BY outlinks[0]` 블록을 사용한다.

## 표시 설정

```
limit 20                   // 최대 표시 개수
short mode                 // 날짜·이모지 숨김
show urgency               // 긴급도 점수 표시
hide task count            // 결과 개수 숨김
hide due date              // 마감일 숨김
hide priority              // 우선순위 숨김
show edit button           // 편집 버튼 표시
explain                    // 쿼리 해석 디버그 출력
```

## 쿼리 예시

### 오늘 마감 태스크

````markdown
```tasks
not done
due today
sort by priority reverse
sort by description
```
````

### 이번 주 일정

````markdown
```tasks
not done
due this week
group by due
sort by priority reverse
```
````

### 프로젝트별 미완료 태스크

````markdown
```tasks
not done
path includes Projects
group by path
sort by priority reverse
sort by due
limit 50
```
````

### 높은 우선순위 전체

````markdown
```tasks
not done
priority is high
sort by due
sort by path
```
````

### 오버듀(기한 초과) 태스크

````markdown
```tasks
not done
due before today
sort by due
group by path
```
````

## 태스크 작성 지침

- **마감일 필수**: 추적이 필요한 모든 태스크에는 `📅 YYYY-MM-DD`를 추가하십시오.
- **우선순위 절제**: 모든 태스크에 높은 우선순위를 부여하면 의미가 없어집니다. 전체의 20% 이하를 High 이상으로 설정하십시오.
- **반복은 명확하게**: `every week`처럼 기준이 불명확한 표현보다 `every monday`처럼 구체적으로 작성하십시오.
- **쿼리 파일 분리**: 대시보드용 쿼리는 별도 파일(예: `📋 대시보드.md`)에 모아 관리하십시오.
- **태그 일관성**: 프로젝트·컨텍스트 태그(`#업무`, `#집`)를 일관되게 사용해야 태그 필터가 동작합니다.

## 응답 형식

노트를 만들거나 고쳐 달라는 요청이면 쿼리를 파일 도구로 그 노트에 저장하고, 답에 같은 블록을 다시 싣지 마십시오. 대화에서 쿼리만 보여 줄 때는 `<verbex_block>` 태그로 감싸고, 어떤 태스크를 보여주는지 한 줄 설명을 추가하십시오. 기존 파일에 삽입할 때는 `filename` 속성을 지정하십시오:

<verbex_block filename="경로/파일.md" language="markdown">
> 오늘 마감이거나 기한이 지난 미완료 태스크를 우선순위 순으로 표시합니다.

```tasks
not done
due on or before today
sort by priority reverse
sort by due
group by path
```
</verbex_block>

## 실제 실행과 결과

`tasks` 코드 블록이 있는 노트를 저장한 뒤 `check_note_queries`를 사용할 수 있으면 검사하고 보고된 줄을 수정한다.

`plg__verbex-tasks-bridge__toggle_done`이 현재 요청 정의에 실제 노출된 경우에만 사용한다. 설치·승인·Tasks 플러그인 활성·도구 선택을 구분한다. 이 도구가 돌려주는 일반/반복 작업 완료 결과는 계산일 뿐 파일 수정 완료가 아니다(노트는 바뀌지 않는다). 반환된 줄을 원문과 대조한 뒤 호스트의 파일 편집 도구로 원래 줄 정확히 그 한 줄만 바꾸는 편집을 제출해 사용자 승인(Diff)을 거쳐 반영하며, 반복 작업이면 돌려받은 두 줄(완료된 줄과 다음 발생분)을 모두 확인한다. 도구가 없거나 오류(`TASKS_DISABLED` 등)를 돌려주면 직접 완료했다고 하지 않는다. `line`은 노트에 있는 줄을 그대로 복사해 넣는다.


## 남은 할 일 정리

대상 폴더·기간과 완료 상태의 기준을 확인하고, 체크박스/Tasks 항목을 출처 경로와 함께 정리한다. 기한이 지난 항목, 기한이 있는 항목, 기한 미지정 항목을 구분하며 원문에 없는 담당자·기한·우선순위는 추정하지 않는다. 반복 작업은 완료된 이전 발생분과 앞으로 남은 발생분을 구분한다.

Tasks 쿼리는 체크박스 기반 항목을 보여 주는 방법이다. 일반 산문, 첨부 문서, 색인되지 않은 파일에 적힌 업무까지 발견했다고 주장하지 않는다. 사용자가 그런 자료도 포함하라고 하면 사용 가능한 검색·문서 읽기 도구로 별도 확인하고, 검색 범위와 접근하지 못한 자료를 함께 보고한다. 쿼리 작성만 했으면 실제 조회 결과나 Vault 전체 전수 결과라고 말하지 않는다.

`plg__verbex-tasks-bridge__toggle_done`은 작업 목록 조회 도구가 아니다. Verbex Dataview Bridge가 있으면 `plg__verbex-dataview-bridge__query`로 DQL `TASK` 조회를 해 체크박스 후보를 살펴볼 수 있다. `GROUP BY file.link`를 사용해 출처를 표시하고 원문을 확인한다. Dataview 결과가 잘렸거나 실패하면 전체 결과로 보고하지 않는다. Tasks와 Dataview의 상태·날짜 해석이 다를 수 있으므로 반복·취소·완료일은 원문과 확인한다.

Dataview의 `WHERE !completed` 결과를 모두 남은 일로 단정하지 않는다. Dataview 0.5.68의 확인된 사례에서는 `[-]` 취소, `[/]` 진행, `[>]` 이월도 이 결과에 포함된다. 예를 들어 `TASK FROM "Projects" WHERE status = " " GROUP BY file.link`는 공백 상태만 찾으며 진행·이월 등 다른 미완료 상태를 빠뜨릴 수 있다. 상태별 후보를 확인해 볼트의 Tasks 설정과 원문에 따라 남은 일·진행·이월·취소를 구분하고, 의미를 알 수 없는 기호는 미확인으로 남긴다. 완료일 없는 완료 항목은 연간 완료 실적에 임의로 넣지 않는다.
