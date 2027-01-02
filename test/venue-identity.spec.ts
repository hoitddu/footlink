import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { publicGrounds, publicGroundStatus, matchesSearch } from "../src/lib/venue-identity";
import { cleanVenue } from "../src/lib/favorite-venues";

test("public football venues agree with the database guard and keep booking separate", () => {
  const migration = readFileSync("supabase/migrations/20270102193000_suwon_grounds.sql", "utf8");
  expect(JSON.parse(migration.split("$data$")[1])).toEqual(publicGrounds);
  expect(publicGrounds.length).toBe(22);
  for (const ground of publicGrounds) {
    expect(cleanVenue(ground)).toBeTruthy();
    expect(publicGroundStatus(ground)).toBe("match");
    const address = (ground.roadAddress || ground.address).replace("경기도", "경기");
    expect(publicGroundStatus({...ground, address})).toBe("match");
    expect(publicGroundStatus({...ground, lat:ground.lat+0.003})).toBe("conflict");
    expect(publicGroundStatus({...ground, address:address+"9"})).toBe("conflict");
    expect(publicGroundStatus({...ground, name:"미등록 구장"})).toBe("unknown");
  }
});

test("place search needs the actual sport, full address, name and a nearby pin", () => {
  const venue = {name:"수원 테스트장", address:"수원시 권선구 연습로 29", lat:37.25,lng:127.03};
  const ref = {...venue, name:"수원테스트장", category:"스포츠>풋살장", address:"다른 지번", roadAddress:"경기도 "+venue.address};
  expect(matchesSearch(venue,[ref])).toBe(true);
  for (const change of [{category:"음식점"}, {name:"다른 풋살장"}, {roadAddress:""}, {lat:37.4},{lng:null}]) {
    expect(matchesSearch(venue,[{...ref,...change}])).toBe(false);
  }
  expect(matchesSearch(venue,null)).toBe(false);
});
