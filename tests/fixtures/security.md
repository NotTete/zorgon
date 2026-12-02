# Security fixture

## Script injection

<script>alert(1)</script>
<img src=x onerror="alert(2)">
<svg onload="alert(3)"><script>alert(4)</script></svg>

## Links

[javascript](javascript:alert(1))
[data](data:text/html,<script>alert(1)</script>)
[vbscript](vbscript:msgbox(1))
[file traversal](../../../../etc/passwd)
[external](https://example.com)

## HTML forms

<form action="https://example.com"><input name="x"><button>go</button></form>

<iframe srcdoc="<script>alert(1)</script>"></iframe>

<object data="https://example.com"></object>
<embed src="https://example.com">

## Mermaid injection

```mermaid
graph TD
  A --> B
  click A "javascript:alert(1)"
```

## Graphviz injection

```dot
digraph G {
  a [label="<img src=x onerror=alert(1)>", image="../../../../etc/passwd"]
}
```

## CSS injection

<div style="position:fixed;inset:0;background:red">overlay</div>

## Images

![remote tracker](https://example.com/tracker.png)
![path traversal](../../../../etc/passwd)
![missing](nope.png)
