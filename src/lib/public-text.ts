// Match the database checks. Do not treat ordinary fees and dates as phone numbers.
export function containsContact(value: string) {
  return /(?:https?:\/\/|www\.|(?:open\.)?kakao\.com|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:01[016789]|\+82[ .()-]*1[016789])(?:[ .()-]*\d){7,8})/i.test(value.normalize("NFKC"));
}
