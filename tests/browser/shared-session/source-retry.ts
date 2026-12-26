// A valid, edited WLS program, distinct from the parked timeout input.
// Keep expected output/cycles independent in the Node runner.
export const sourceRetry = `// WLS-PY/1 — pure computation; no external effects
@576.6nm CONST {"line":1,"args":[1342]}
@576.6nm CONST {"line":1,"args":[9]}
@528.94nm ADD {"line":1,"args":[]}
@545.96nm CALL {"line":1,"args":["print",1]}
@572.55nm DROP {"line":1,"args":[]}
@576.6nm CONST {"line":2,"args":[6]}
@576.6nm CONST {"line":2,"args":[7]}
@581.42nm MUL {"line":2,"args":[]}
@545.96nm CALL {"line":2,"args":["print",1]}
@572.55nm DROP {"line":2,"args":[]}
@559.79nm HALT {"line":2,"args":[]}`;
