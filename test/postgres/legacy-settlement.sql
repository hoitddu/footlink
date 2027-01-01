-- Only runs in bootstrap's rollback rehearsal, before the on-site-only migration.
do $$
declare
  host_user uuid:=gen_random_uuid(); guest_user uuid:=gen_random_uuid();
  host_profile uuid; guest_profile uuid; game uuid; request uuid;
begin
  insert into footlink_private.members(user_id,consent_version)
    values(host_user,'2027-01-01'),(guest_user,'2027-01-01');
  perform set_config('request.jwt.claim.sub',host_user::text,true);
  insert into public.profiles(auth_user_id,nickname,age,skill_level)
    values(host_user,'예약자',27,'mid') returning id into host_profile;
  game:=public.beta_publish(jsonb_build_object(
    'title','이전 대관','address','경기 수원시 영통구','lat',37.25,'lng',127.03,
    'fee',10000,'total_slots',2,'duration_minutes',90,'start_at',now()+interval '1 day',
    'sport_type','futsal','futsal_format','5vs5','skill_level','mid','position_targets','[]'::jsonb,
    'contact_type','phone','contact_link','01000000001','setting','indoor','settlement','advance',
    'venue_confirmed',true,'venue_rules','대관료 포함','cancel_policy','우천 취소 전액 환불'));
  perform set_config('request.jwt.claim.sub',guest_user::text,true);
  insert into public.profiles(auth_user_id,nickname,age,skill_level)
    values(guest_user,'신청자',22,'mid') returning id into guest_profile;
  request:=public.submit_match_request(game);
  perform set_config('request.jwt.claim.sub',host_user::text,true);
  perform public.accept_match_request(request);
  perform public.confirm_match_request(request);
  perform set_config('request.jwt.claim.sub',guest_user::text,true);
  perform public.request_match_cancellation(request);
  perform set_config('request.jwt.claim.sub',host_user::text,true);
  perform public.cancel_match_request_confirmation(request);
  -- A previously confirmed row without a corresponding attendance entry.
  perform set_config('request.jwt.claim.sub',guest_user::text,true);
  insert into public.match_requests(match_id,requester_profile_id,host_profile_id,requested_count,entry_channel,status)
    values(game,guest_profile,host_profile,1,'phone','confirmed');
end $$;
