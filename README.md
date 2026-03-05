# LightroomControl PWA

Lightroom WebSocket API(9.1) 기반 원격 조절기입니다.

## 실행

```bash
npm install
npm run dev
```

프로덕션 빌드:

```bash
npm run build
npm run preview
```

## 사용 순서

1. Lightroom에서 `Enable external controllers` 옵션을 켭니다.
2. 앱에서 Host/Port를 입력합니다. 기본값은 `127.0.0.1:7682` 입니다.
3. `Lightroom 연결`을 누르면 `register` 호출이 수행되고 조절값이 동기화됩니다.
4. 슬라이더/버튼/키보드 조절 시 즉시 `setValue`가 전송됩니다.

## 키보드 조작

- `ArrowUp/ArrowDown`: 컨트롤 이동
- `ArrowLeft/ArrowRight`: 소량 감소/증가
- `Shift + ArrowLeft/ArrowRight`: 큰값 감소/증가
- 각 항목별 단축키는 버튼에 표시됩니다.

## 컨트롤 확장 방법

`src/lib/controlDefinitions.ts`에서 항목을 추가/변경하면 됩니다.

- `group`: 섹션(조명/색상/Effect)
- `parameterCandidates`: Lightroom 파라미터 후보명
- `fallback`: min/max/precision/smallStep/largeStep
- `shortcuts`: 버튼별 단축키

예시:

```ts
{
  id: 'clarity',
  label: 'Clarity',
  group: 'Effect',
  parameterCandidates: ['Clarity2012', 'Clarity'],
  fallback: { min: -100, max: 100, precision: 1, smallStep: 5, largeStep: 20 },
  shortcuts: {
    smallDecrement: 'j',
    smallIncrement: 'l',
    largeDecrement: 'shift+j',
    largeIncrement: 'shift+l',
  },
}
```
