/** Compatibility navigation helper; feedback pages are owned by the installed plugin. */
import { installFeedbackNavigation } from '../../../page_design/frontend/src/feedback/feedbackNavigation';
export function installNativeFeedbackNavigation(select:(id:string)=>void){
  return installFeedbackNavigation(page=>select(page==='dashboard'?'somnus-feedback-dashboard':'somnus-feedback-issues'));
}
