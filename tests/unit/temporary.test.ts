import {expect,it} from 'vitest'
import {temporaryEvidence} from '../../src/main/memory'
it('keeps a one-trip override out of persistent preferences',()=>{
 expect(temporaryEvidence('这次第二天早上六点起飞，最重要的是住在航站楼里。','住在航站楼里')).toBe(true)
 expect(temporaryEvidence('我平时住地铁旁，这次住机场','我平时住地铁旁')).toBe(false)
 expect(temporaryEvidence('这次住机场，以后都住地铁旁','以后都住地铁旁')).toBe(false)
})
