// What a file is for. Search treats real source differently from tests and
// examples: in Express, 3,002 of the 3,111 functions are tests or examples,
// and they used to crowd the real code out of every answer.

const TEST = /(^|\/)(__tests__|__mocks__|__snapshots__|tests?|specs?|e2e|cypress|playwright|fixtures?|testdata|test-utils)\/|\.(test|spec|e2e|cy|stories)\.[a-z]+$|(^|\/)(test_[^/]*|conftest|[^/]*_test)\.(py|go|rb|rs)$|(Test|Tests|Spec)\.(java|kt|cs|swift|php)$/
const EXAMPLE = /(^|\/)(examples?|demos?|samples?|benchmarks?|playground)\//i
const GENERATED = /\.(min|bundle|generated|pb)\.|(^|\/)(generated|third[_-]?party)\/|\.d\.ts$|(^|\/)migrations\/\d/

function roleOf(filePath) {
  if (GENERATED.test(filePath)) return 'generated'
  if (TEST.test(filePath)) return 'test'
  if (EXAMPLE.test(filePath)) return 'example'
  return 'source'
}

module.exports = { roleOf }
