import { ChoiceButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AGE_BANDS, SKILL_LEVELS, getAgeBandLabel, getSkillLevelLabel } from "@/lib/constants";
import { MAX_NICKNAME_LENGTH } from "@/lib/listing-validation";
import type { SkillLevel } from "@/lib/types";

type PlayerFieldsProps = {
  nickname: string;
  setNickname: (name: string) => void;
  ageBand: number;
  setAgeBand: (age: number) => void;
  skillLevel: SkillLevel | null;
  setSkillLevel: (level: SkillLevel) => void;
};

export function PlayerFields({
  nickname,
  setNickname,
  ageBand,
  setAgeBand,
  skillLevel,
  setSkillLevel,
}: PlayerFieldsProps) {
  return (
    <>
      <label className="block space-y-2">
        <span className="block text-sm font-bold">닉네임</span>
        <Input
          value={nickname}
          onChange={(event) => setNickname(event.target.value)}
          autoComplete="nickname"
          maxLength={MAX_NICKNAME_LENGTH}
          required
          placeholder="앱에서 보일 이름"
        />
      </label>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-bold">연령대</legend>
        <div className="grid grid-cols-3 gap-1.5 min-[368px]:grid-cols-5">
          {AGE_BANDS.map((band) => (
            <ChoiceButton
              key={band.value}
              selected={getAgeBandLabel(ageBand) === band.label}
              onClick={() => setAgeBand(band.value)}
              className="px-0.5 text-[14px]"
            >
              {band.label}
            </ChoiceButton>
          ))}
        </div>
      </fieldset>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-bold">실력</legend>
        <div className="grid grid-cols-4 gap-1.5">
          {SKILL_LEVELS.map((skill) => (
            <ChoiceButton
              key={skill}
              selected={skillLevel === skill}
              onClick={() => setSkillLevel(skill)}
            >
              {getSkillLevelLabel(skill)}
            </ChoiceButton>
          ))}
        </div>
      </fieldset>
    </>
  );
}
