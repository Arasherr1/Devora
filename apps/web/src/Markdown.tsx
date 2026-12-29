import { Component } from 'react'
import Markdown from 'react-markdown'
import { ErrorText } from './ui'
import { editorCopy as copy } from './editorCopy'

// Repository text is untrusted. No raw HTML, active links, images or plugins.
// A malformed document must never take down the open editor.
export default class ReadingView extends Component<{ text: string }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed) return <ErrorText message={copy.markdownError} />
    if (new Blob([this.props.text]).size > 65536) return <ErrorText message={copy.markdownLimit} />
    return (
      <article aria-label={copy.markdown} className="markdown-reader" tabIndex={0} dir="auto">
        <Markdown skipHtml disallowedElements={['a', 'img']} unwrapDisallowed>
          {this.props.text}
        </Markdown>
      </article>
    )
  }
}
