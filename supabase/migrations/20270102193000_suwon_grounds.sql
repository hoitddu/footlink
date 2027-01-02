-- Suwon City, 2026-03-20. https://www.data.go.kr/data/15051577/fileData.do
-- Only Suwon addresses for football/futsal. No contact or operator data.
-- Client and database both check the public name. No writable "verified" flag.
create function footlink_private.ground_address(input text) returns text
language sql immutable strict set search_path=pg_catalog as $$
  select regexp_replace(regexp_replace(regexp_replace(
    normalize(input,NFKC),'[[:space:]]','','g'),
    '^(대한민국)?(경기도?)?수원시?', '수원'), '번지$', '');
$$;
revoke all on function footlink_private.ground_address(text) from public,anon,authenticated,service_role;
create function footlink_private.validate_ground() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare
  ground record;
  distance_term double precision;
begin
  select * into ground from jsonb_to_recordset($data$[
  {"name": "수원종합운동장 주경기장", "address": "경기도 수원시 장안구 조원동 775번지", "roadAddress": "경기도 수원시 장안구 경수대로 893", "lat": 37.3002178, "lng": 127.0097112},
  {"name": "수원종합운동장 보조구장", "address": "경기도 수원시 장안구 조원동 775번지", "roadAddress": "경기도 수원시 장안구 경수대로 893", "lat": 37.3002178, "lng": 127.0097112},
  {"name": "서수원칠보체육관 인조잔디구장", "address": "경기도 수원시 권선구 금곡동 1071번지", "roadAddress": "경기도 수원시 권선구 서수원로577번길 171", "lat": 37.27627703, "lng": 126.9483014},
  {"name": "광교웰빙국민체육센터 풋살장", "address": "경기도 수원시 영통구 이의동 1183번지", "roadAddress": "경기도 수원시 영통구 웰빙타운로 73", "lat": 37.30555265, "lng": 127.0431568},
  {"name": "서호체육센터 풋살장", "address": "경기도 수원시 팔달구 화서동 410-6번지", "roadAddress": "경기도 수원시 팔달구 수성로 120", "lat": 37.28431671, "lng": 126.9862605},
  {"name": "연암배수지 체육시설 풋살장", "address": "경기도 수원시 영통구 이의동 1291", "roadAddress": "경기도 수원시 영통구 광교로 85", "lat": 37.28989789, "lng": 127.0416645},
  {"name": "만석인조잔디구장", "address": "경기도 수원시 장안구 송죽동 305-1", "roadAddress": "경기도 수원시 장안구 정조로 1087", "lat": 37.30179238, "lng": 127.0025472},
  {"name": "여기산인조잔디구장", "address": "경기도 수원시 권선구 서둔동 256", "roadAddress": "경기도 수원시 권선구 여기산로26번길 30", "lat": 37.28081019, "lng": 126.9799777},
  {"name": "지방산업단지인조잔디구장", "address": "경기도 수원시 권선구 고색동 917", "roadAddress": "경기도 수원시 권선구 오목천로152번길 29", "lat": 37.24371041, "lng": 126.9782822},
  {"name": "매탄인조잔디구장", "address": "경기도 수원시 영통구 매탄동 811번지", "roadAddress": "경기도 수원시 영통구 매탄로 185", "lat": 37.26873154, "lng": 127.0456915},
  {"name": "고색중보들공원 풋살구장", "address": "경기도 수원시 권선구 고색동 1129", "roadAddress": "경기도 수원시 권선구 오목천로 272", "lat": 37.24753667, "lng": 126.9896215},
  {"name": "마중공원 풋살구장", "address": "경기도 수원시 권선구 권선동 1348", "roadAddress": "경기도 수원시 권선구 경수대로 88", "lat": 37.23574436, "lng": 127.0215156},
  {"name": "당수체육공원 풋살구장", "address": "경기도 수원시 권선구 당수동 162-1", "roadAddress": "경기도 수원시 권선구 당수로 235", "lat": 37.29204256, "lng": 126.943043},
  {"name": "서수원주민편익시설 축구장", "address": "경기도 수원시 권선구 고색동 905-19번지", "roadAddress": "경기도 수원시 권선구 매송고색로 620", "lat": 37.24774284, "lng": 126.9728985},
  {"name": "만석공원 클레이 축구장", "address": "경기도 수원시 장안구 송죽동 434", "roadAddress": "", "lat": 37.30045508, "lng": 127.0014437},
  {"name": "숙지산공원 축구장", "address": "경기도 수원시 팔달구 화서동 264", "roadAddress": "", "lat": 37.2843718, "lng": 126.9970295},
  {"name": "아낌없이주는나무어린이공원 풋살구장", "address": "경기도 수원시 팔달구 우만동 487", "roadAddress": "경기도 수원시 팔달구 세지로399번길 46", "lat": 37.28716739, "lng": 127.0278688},
  {"name": "드라마센터어린이공원 축구장", "address": "경기도 수원시 팔달구 인계동 948", "roadAddress": "", "lat": 37.27009674, "lng": 127.0292301},
  {"name": "권선구청 다목적구장", "address": "경기도 수원시 권선구 탑동 900번지", "roadAddress": "경기도 수원시 권선구 호매실로 12", "lat": 37.25764489, "lng": 126.9719386},
  {"name": "과선교하부 풋살장", "address": "경기도 수원시 권선구 평동 175-23", "roadAddress": "", "lat": 37.26343202, "lng": 127.0000298},
  {"name": "솔대공원 풋살장", "address": "경기도 수원시 권선구 고색동 992", "roadAddress": "경기도 수원시 권선구 서부로 1417", "lat": 37.23618085, "lng": 126.9817275},
  {"name": "황골공원 풋살구장", "address": "경기도 수원시 영통구 영통1동 948-2", "roadAddress": "경기도 수원시 영통구 영통로 530", "lat": 37.26636538, "lng": 127.0785934}
]$data$::jsonb)
    as g(name text,address text,"roadAddress" text,lat float8,lng float8)
    where regexp_replace(normalize(new.title,NFKC),'[[:space:]]','','g') =
      regexp_replace(g.name,'[[:space:]]','','g');
  if found then
    distance_term:=sin(radians(new.lat-ground.lat)/2)^2 +
      cos(radians(ground.lat))*cos(radians(new.lat))*sin(radians(new.lng-ground.lng)/2)^2;
    if footlink_private.ground_address(new.address) not in (
       footlink_private.ground_address(ground.address),footlink_private.ground_address(ground."roadAddress"))
       or distance_term > sin(0.15/(2*6371.0))^2 then
      raise exception 'INVALID_LISTING';
    end if;
  end if;
  return new;
end $$;
revoke all on function footlink_private.validate_ground() from public,anon,authenticated,service_role;
create trigger check_known_ground before insert or update of title,address,lat,lng on public.matches
  for each row execute function footlink_private.validate_ground();
