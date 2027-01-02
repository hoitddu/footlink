# 풋링크 간편 로그인 설정

간편 로그인은 기본으로 꺼져 있다. 기존 이메일 복구는 그대로 유지된다. 처음 로그인할 때 Supabase에 인증 계정이 생길 수 있다. 실제 회원 등록은 별도로 유효한 초대, 잔여 정원, 본인 동의와 가입 상태를 확인한다. 운영자 권한은 자동 부여하지 않는다.

## 서로 다른 두 복귀 주소

| 등록하는 곳 | 등록할 주소 |
| --- | --- |
| 카카오 및 Google 개발자 콘솔 | Supabase의 해당 공급자 화면에 표시된 Callback URL인 `https://<project-ref>.supabase.co/auth/v1/callback` |
| Supabase Authentication → URL Configuration → Redirect URLs | `https://footlink-gray.vercel.app/auth/callback` |
| Supabase Site URL 및 Google 승인된 JavaScript 원본 | `https://footlink-gray.vercel.app` |

운영 도메인을 바꾸면 위의 풋링크 주소와 서버 환경 변수 `FOOTLINK_OAUTH_ORIGIN`을 함께 바꾼다. 허용 목록에는 정확한 주소를 넣고 초대값, 쿼리, 와일드카드, 배포 미리보기 주소를 넣지 않는다.

## 필요한 공급자만 연결

1. [카카오 설정](https://supabase.com/docs/guides/auth/social-sign-in/auth-kakao)에서 비즈 앱의 카카오 로그인을 켠다. REST API 키의 리다이렉트 URI를 등록하고 Client Secret을 활성화한다. 동의 항목 `account_email`, `profile_nickname`, `profile_image`를 확인한다. Supabase 카카오 공급자에 REST API 키와 Client Secret을 입력한다. 풋링크 가입에는 인증된 이메일이 필요하므로 이메일 없는 사용자 허용은 끈다.
2. [Google 설정](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)은 선택 사항이다. 웹 애플리케이션용 OAuth 클라이언트와 기본 범위 `openid`, `userinfo.email`, `userinfo.profile`을 설정한다. Supabase Google 공급자에 클라이언트 ID와 보안 비밀을 입력한다. 외부 공개 전에 동의 화면의 대상과 게시 상태를 확인한다.
3. 로그인 제공자가 전달하는 정보, 보관 및 삭제, 위탁과 국외 처리 내용을 공개 안내에 반영하고 확인한다. 공개 안내 5개가 모두 갖춰져야 버튼이 노출된다. 운영 서버에 `FOOTLINK_OAUTH_PROVIDERS=kakao` 또는 `google`, 두 곳 모두 준비되면 `kakao,google`을 설정하고 다시 배포한다. 공급자 비밀 키는 Supabase에만 입력한다. 유료 기능 활성화나 별도 문자 발송은 필요하지 않다. 공개 전 각 공급자의 실제 무료 한도를 확인한다.

카카오만 사용하면 로그아웃 상태에서 카카오 버튼만 표시한다. 별도 이메일 로그인을 제공하려면 [메일 복구](auth-delivery.md) 검증 후 `FOOTLINK_EMAIL_LOGIN=ready`를 설정한다. 이메일 경기 알림 설정은 별도다. 로그인 요청 한도 초과 시에는 자동 재시도 없이 원래 초대 화면에서 다시 시도할 수 있다.

## 개방 전 확인과 중단

- 운영 환경에서 `npm run check:launch -- --kakao`로 카카오 선택 여부, 풋링크 운영 주소와 공개 안내 다섯 항목을 확인한다. 출력에는 누락된 설정 이름만 남긴다. 주소 변경 시 점검 스크립트의 허용 주소도 갱신한다. Vercel에 저장한 변경은 새 운영 배포 이후에 적용되므로 배포를 확인하고 `node scripts/launch-watch.mjs`로 비회원 화면을 대조한다.
- 카카오 단독 모드에서 고지나 복귀 주소가 준비되지 않으면 비회원 계정 화면에 준비 안내를 표시한다. 이때 이메일 인증을 임시로 켜지 않는다. 첫 운영자는 초대 링크 없이 `/account`에서 카카오로 로그인한다. 본인 확인과 별도 권한 등록 후 새로고침해 운영자 도구가 표시되는지 확인한다.
- 본인 소유 계정으로 `/account`에서 취소와 재로그인을 확인한다. 카카오톡 안에서는 Google 로그인 대신 복사 버튼을 제공한다. 링크를 Safari나 Chrome에 붙여 넣고 **그 브라우저에서 다시 시작**한다.
- 실제 휴대폰에서 `/join` 초대 링크를 열어 동의 전후의 회원 수, 새로고침 및 중복 가입 차단, 기존 회원 복귀를 확인한다. 로그인 중 다른 탭에 기존 계정이 생기면 계정을 교체하지 않는다. 초대 링크 전체, 인증 코드와 쿠키를 화면 캡처나 장애 기록에 남기지 않는다.
- 운영 화면에서 우선 신규 초대를 중단한다. 특정 로그인 공급자만 장애가 나면 환경 변수에서 해당 이름을 빼고 다시 배포한다. 직접 인증 요청까지 차단해야 한다면 Supabase에서도 해당 공급자를 끈다. 기존 회원에게 남은 로그인 경로를 먼저 확인한다.
- 로컬 `node test/connected-local.mjs`는 실제 Next 앱과 Supabase SDK, 모의 공급자로만 시험한다. 실제 카카오·Google 승인이나 실기기 검증을 대신하지 않는다.
