import { expect, it } from "vitest";
import type { Match } from "./model";
import { preselectVerifiedLearnedAnswers } from "./learning-policy";

const match = (suggestions: NonNullable<Match["answerSuggestions"]>): Match => ({id:"field",label:"Favorite editor?",field:null,value:"",kind:"text",sensitive:false,selected:false,answerSuggestions:suggestions});
const suggestion = (overrides: Partial<NonNullable<Match["answerSuggestions"]>[number]> = {}) => ({id:"a1",question:"Favorite editor?",answer:"Vim",value:"Vim",category:"general",score:.95,confidence:.95,verification:"verified",source:"learned",reasons:[],...overrides});

it("keeps learned answers as suggestions unless the profile opted into preselection", () => {
  const before = match([suggestion()]);
  expect(preselectVerifiedLearnedAnswers([before],false)[0]).toBe(before);
  expect(preselectVerifiedLearnedAnswers([before],true)[0]).toMatchObject({selected:true,value:"Vim",answerId:"a1"});
});

it.each([
  suggestion({confidence:.89}),
  suggestion({score:.89}),
  suggestion({source:"manual"}),
  suggestion({verification:"user-approved"}),
])("does not preselect an untrusted or lower-confidence answer", candidate => {
  expect(preselectVerifiedLearnedAnswers([match([candidate])],true)[0].selected).toBe(false);
});

it("leaves close competing answers for the user to choose", () => {
  const first = suggestion({score:.95});
  const second = suggestion({id:"a2",answer:"Emacs",value:"Emacs",score:.9});
  expect(preselectVerifiedLearnedAnswers([match([first,second])],true)[0].selected).toBe(false);
});
