# FootLink 네이버 지도 연결 안내

네이버 클라우드의 **Maps**와 **NAVER API HUB**에 각각 앱을 한 개씩 등록한다. 두 앱의 이름은 **FootLink**, 지도 서비스 주소는 **https://footlink-gray.vercel.app**이다. 개인정보나 인증 정보를 GitHub, 채팅, 화면 캡처 또는 배포 로그에 남기지 않는다.

## 1. 지도 표시와 도로명 주소 찾기

1. 네이버 클라우드에 로그인한 뒤 콘솔에서 한국 VPC → All Services → Application Services → [Maps → Application](https://console.ncloud.com/maps/application)을 연다.
2. **대표 계정 확인**을 누른다. 미지정 상태라면 최초 Maps 이용 신청 계정이 대표 계정으로 지정되므로 계정 소유자와 필수 약관을 확인하고 신청한다. 신청 후 대표 계정 여부를 다시 확인한다. 무료량 미제공 안내가 뜨거나 다른 앱과 합산한 무료 잔여량이 불확실하거나 결제·유료 전환이 필요하면 연결을 보류한다.
3. 기존 FootLink 앱이 있으면 먼저 설정을 확인한다. 새로 등록할 때 **Dynamic Map**과 **Geocoding**만 선택한다. 웹 서비스 URL에는 FootLink 운영 호스트만 등록한다. 공용 상위 도메인 vercel.app 전체를 허용하지 않는다. 길찾기는 네이버 지도 앱과 웹으로 연결하므로 Directions API를 신청할 필요가 없다.
4. 각 API의 **한도 및 알림 설정**에서 일·월 한도를 저장하고 **한도 초과 사용**을 해제한다. 베타 권장 상한은 지도 일 1,000건·월 10,000건, 주소 변환 일 100건·월 1,000건이다. 실제 설정 가능한 값과 다른 앱 이용량을 확인하고, 전체가 대표 계정 무료량 이내인지 검토한다. 한도 알림만으로 호출이 중단되지는 않는다.
5. 인증 정보에서 Client ID와 Client Secret을 확인한다. 아래 설정에서 지도 ID만 웹 SDK에 노출된다.

[공식 발급·한도 안내](https://guide.ncloud-docs.com/docs/application-maps-app-vpc) · [공식 무료 이용량 안내](https://www.ncloud.com/support/faq/prod/2828)

## 2. 구장 이름으로 지역 검색

1. 네이버 클라우드 콘솔에서 한국 VPC → All Services → Application Services → [NAVER API HUB → Application](https://console.ncloud.com/naver-api-hub/application)을 연다. **FootLink**가 이미 있으면 해당 앱을 선택한다.
2. 처음 등록할 때는 **Application 등록**에서 **지역 NAVER 검색 (NAVER Search Local API)** 하나만 선택하고 다음 → FootLink → 완료를 누른다. 다른 앱의 키와 한도는 건드리지 않는다.
3. **FootLink → 지역 → 한도 및 알림 → 한도 설정**에서 베타 권장 상한을 일 100회, 월 1,000회로 저장한다. 앱 목록에 돌아와 실제 표시된 두 한도를 확인한다. 적용 직후 수초간 한도가 초과될 수 있다.
4. **인증 정보**에서 검색용 Client ID와 Client Secret을 확인한다. 지도와 검색에 각각 해당 서비스의 키 쌍을 사용한다. 서버에서는 API HUB의 `/search/v1/local` 경로에 게이트웨이 인증 헤더를 보내고 한 번에 최대 5개만 요청한다.
5. API HUB는 현재 한시 무료다. 활성화 전 요금 공지를 확인하고 무료 제공이 끝나면 유료 전환 전에 검색을 중단한다. 검색이 꺼져도 직접 입력과 지도 핀은 사용할 수 있다.

[신규 발급 이관 공지](https://developers.naver.com/notice/article/32530) · [등록·한도 설정](https://guide.ncloud-docs.com/docs/apihub-application) · [요금 및 호출 제한](https://guide.ncloud-docs.com/docs/apihub-overview) · [지역 검색 사양](https://api.ncloud-docs.com/docs/naver-api-hub-search-local) · [2027년 1월 25일 한도 변경 공지](https://support.ncloud.com/notice/2366)

## 3. Vercel 연결

FootLink 프로젝트 → Settings → Environment Variables에서 Production 범위만 사용한다. 미리보기에는 운영 키를 복사하지 않는다. 서버 값은 Sensitive 설정을 사용한다. 저장 후 새 빌드가 필요하다.

| 변수 | 넣을 값 | 노출 범위 |
| --- | --- | --- |
| NEXT_PUBLIC_NAVER_MAP_CLIENT_ID | 네이버 클라우드 지도 Client ID | 웹 지도 |
| NAVER_MAP_CLIENT_SECRET | 네이버 클라우드 지도 Client Secret | 서버 |
| NAVER_SEARCH_CLIENT_ID | NAVER API HUB 지역 검색 Client ID | 서버 |
| NAVER_SEARCH_CLIENT_SECRET | NAVER API HUB 지역 검색 Client Secret | 서버 |
| NEXT_PUBLIC_NAVER_MAPS_ENABLED | 대표 계정·무료 한도·도메인 설정을 확인한 뒤 true | 빌드 |
| NEXT_PUBLIC_NAVER_SEARCH_ENABLED | 검색 앱 한도와 무료 제공 기간 확인 후 true | 빌드 |

두 기능은 기본적으로 꺼져 있다. 사용을 멈출 때는 해당 스위치를 false로 변경 후 재빌드한다. 긴급 차단은 제공사 콘솔에서 즉시 조치한다. 검색은 초대 회원에게만 허용하며, 서버 인스턴스마다 회원별 분당 12회, 전체 초당 8회로 제한한다. 순간 요청 제한 외에 서버 전체가 공유하는 아래 일·월 한도도 적용한다.

## 4. 이용 방법과 확인할 사항

- 경기 찾기에서 **지도 보기**를 누른다. 필터를 적용한 뒤 숫자 핀이나 경기장 선택 목록을 누른다. 같은 좌표에 여러 경기가 있으면 함께 보인다. 상세 화면에서 뒤로 가도 구장과 조건이 유지된다.
- 경기 상세의 **경기장 지도 보기**로 위치를 확인한다. 모바일에서는 **네이버 지도 길찾기**로 앱을 열 수 있다. 앱을 쓸 수 없으면 웹 지도나 주소 복사를 이용한다. 과거 임시 좌표가 있는 구장은 핀과 앱 길찾기를 숨긴다.
- 모집자는 예약 내역의 구장명을 입력하고 **구장 검색**으로 참고할 위치를 찾는다. 네이버 검색 결과는 출처와 함께 일시적으로 보여주며 모집 글이나 즐겨찾기에 자동 저장하지 않는다. 예약 주소를 직접 입력하고 **주소로 찾기**에서 선택하거나, 지도에 핀을 찍고 주소와 위치를 확인한다. 주소 변환이 실패하면 실제 좌표를 직접 입력할 수 있다. 수원시청 임시 좌표는 사용할 수 없다.
- **구장 즐겨찾기**는 프로필별로 이 브라우저에 20곳까지 저장한다. 모집 화면에서 다시 불러오거나 프로필에서 해제한다. 다른 기기와 동기화하지 않는다.
- 배포 후 실도메인에서 지도 표시, 실제 구장명과 도로명 주소 결과, iOS·Android 네이버 지도 연결, 무료 잔여량을 확인한다. 키를 발급받기 전의 모의 시험만으로 실서비스 인증을 완료 처리하지 않는다.

## 5. 로컬 검증

실제 인증 정보가 없는 별도 디렉터리에서 실행한다. 로컬 서버는 127.0.0.1 포트 3100을 사용한다. 환경별로 기존 서버를 종료한 뒤 빌드와 서버를 다시 시작한다.

- 두 기능이 꺼진 데모 빌드에서 Playwright의 test 폴더 전체를 실행한다.
- NEXT_PUBLIC_APP_DATA_SOURCE=demo, NEXT_PUBLIC_NAVER_MAPS_ENABLED=true, NEXT_PUBLIC_NAVER_SEARCH_ENABLED=true, NEXT_PUBLIC_NAVER_MAP_CLIENT_ID=local-map-test 조합으로 별도 빌드하고 같은 설정으로 서버를 띄운다. node test/naver-enabled.mjs가 외부 요청을 차단하고 지도 SDK와 검색을 모의한다.
- node test/connected-local.mjs는 전용 로컬 빌드에서 인증·API 응답을 모의한다. 실제 Supabase나 네이버 호출을 사용하지 않는다.

## 구장 검색과 주소 변환의 공통 한도

`20270102000700_venue_budget.sql`을 적용한 뒤 **최초 잔여량 확인 전에는 서버 호출을 잠근다.** 초기화는 앱 호출 경로를 중단한 채 DB 소유자 전용 연결에서 진행한다. 웹 앱, 관리자 화면, 발송기로 잔여량을 변경할 수 없다.

1. 네이버 콘솔에서 해당 서비스의 무료 제공 여부, 대표 계정 전체 및 다른 앱의 사용량, 일·월 한도와 초과 시 차단을 확인한다. 발급한 키를 함께 쓰는 구버전과 다른 호출 경로를 확인한다. 합산 잔여량이나 초과 차단이 불명확하면 해당 기능을 끈 채 주소와 좌표 직접 입력을 유지한다.
2. 독립적으로 확보한 범위에서 구장명 검색과 주소 변환 각각 최대 하루 100회, 월 1,000회까지 허용한다. 두 값 모두 한국 시간 달력 기준이다. 이미 사용한 호출량을 반영해 **잔여량**을 계산한다. 이후 달에도 각 기능에 이 상한을 배정할 수 있을 때만 설정한다.
3. 승인받은 서비스별로 아래 함수를 바인딩 변수와 함께 한 번만 실행한다. 첫 변수는 구장명 검색 `search` 또는 주소 변환 `address`, 두 번째는 오늘 잔여량 0~100, 세 번째는 이번 달 잔여량 0~1,000이다. 둘 중 더 작은 수만큼 오늘 사용할 수 있다.

```sql
select footlink_private.seed_venue_budget($1::text, $2::integer, $3::integer);
```

4. `beta_staff_access`부터 구장명 검색의 한시 무료 제공 기간을 매번 확인한다. 최초 한도 등록만으로는 구장명 검색이 열리지 않는다. DB 소유자가 공급자의 최신 요금 공지와 전체 이용량을 확인한 후 아래와 같이 한국 시간 기준 **최초 중단일**을 별도로 설정한다. 예고된 유료 전환일보다 앞서 중단한다. 중단일이 비어 있거나 당일이 되면 새 호출을 허용하지 않는다. 날짜 갱신 시 이전 사용량은 그대로 유지하며 예산을 다시 만들지 않는다. 즉시 중지할 때는 `free_until`을 NULL로 변경한다. 주소 변환은 별도 Maps 한도를 사용한다.

```sql
update footlink_private.venue_budget set free_until=$1::date
where kind='search' and current_user=session_user and auth.uid() is null;
```

5. 운영 화면의 ‘구장 검색 한도’에서 잔여량을 확인한다. 새 날짜에는 일 한도, 새 달에는 두 한도가 갱신된다. 0회 설정은 해당 기간에만 유효하다. 재배포하거나 재시작해도 다시 등록하지 않는다. 복원 시 과거 시점의 잔여량을 그대로 사용하지 말고 호출을 멈춘 뒤 실제 사용량과 대조한다.
6. 서버는 초대 회원 여부를 확인하고 DB에서 1회를 먼저 차감한 뒤 네이버에 요청한다. 중단·오류·시간 초과 시 자동 재시도나 반환을 하지 않는다. DB에는 기능 종류와 기준일, 사용 횟수만 저장한다. 주소와 구장명, 회원 ID는 이 집계에 넣지 않는다.

이 한도는 풋링크 서버를 거치는 두 요청에만 적용된다. 브라우저의 지도 표시, 타 앱과 이전 버전 사용량, 서비스별 무료 제공 조건은 네이버 콘솔에서 따로 관리한다.
