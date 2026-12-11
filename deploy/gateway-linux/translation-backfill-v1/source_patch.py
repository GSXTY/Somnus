"""Semantic, method-level patches: retain unrelated installed source and hooks."""
import ast
import hashlib
import json

CONTRACT_VERSION = 2
SERIALIZER = 'somnus-ast-json-1'


class PatchError(ValueError):
    pass


def fingerprint(node):
    """Cross-version semantic wire format, independent of ast.dump defaults.

    Only empty/None AST *attributes* are omitted. Sequence positions, including
    None entries in kw_defaults and Dict keys, remain significant.
    """
    def value(item):
        if isinstance(item, ast.AST):
            result={'node':type(item).__name__}
            for name in item._fields:
                if not hasattr(item,name):continue
                child=getattr(item,name)
                if child is None or isinstance(child,list) and len(child)==0:continue
                result[name]=value(child)
            return result
        if isinstance(item,list):return [value(child) for child in item]
        if isinstance(item,tuple):return {'tuple':[value(child) for child in item]}
        if item is None or type(item) in (str,int,bool):return item
        if isinstance(item,bytes):return {'bytes':item.hex()}
        if isinstance(item,float):return {'float':item.hex()}
        if isinstance(item,complex):return {'complex':[item.real.hex(),item.imag.hex()]}
        if item is Ellipsis:return {'ellipsis':True}
        raise PatchError('Unsupported AST field type in semantic contract')
    return json.dumps(value(node),ensure_ascii=True,sort_keys=True,separators=(',',':'))


def key(node):
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        return type(node).__name__ + ':' + node.name
    if isinstance(node, ast.Assign):
        if all(isinstance(target, ast.Name) for target in node.targets):
            return 'Assign:' + ','.join(target.id for target in node.targets)
    if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
        return 'AnnAssign:' + node.target.id
    if isinstance(node, ast.ImportFrom):
        return 'ImportFrom:' + '.' * node.level + (node.module or '')
    if isinstance(node, ast.Import):
        return 'Import:' + ','.join(alias.name for alias in node.names)
    return 'Opaque:' + hashlib.sha256(fingerprint(node).encode()).hexdigest()


def nodes(scope):
    result = {}
    for node in scope.body:
        ident = key(node)
        if ident in result:
            raise PatchError('Ambiguous Python declaration in reviewed scope')
        result[ident] = node
    return result


def segment(text, node):
    return ''.join(text.splitlines(True)[node.lineno - 1:node.end_lineno]).rstrip('\r\n') + '\n'


def class_header(node):
    return fingerprint([node.bases,node.keywords,node.decorator_list])


def recipe(before, after):
    old, new = ast.parse(before), ast.parse(after)
    operations, guards = [], []

    def compare(a, b, scope):
        left, right = nodes(a), nodes(b)
        for ident, node in left.items():
            if ident not in right:
                raise PatchError('Deleting an existing declaration is not allowed')
            target = right[ident]
            if isinstance(node, ast.ClassDef):
                if class_header(node) != class_header(target):
                    raise PatchError('Changing existing Python class inheritance is not allowed')
                guards.append(dict(scope=scope, key=ident, header=class_header(node)))
                compare(node, target, [*scope, ident])
            elif fingerprint(node) == fingerprint(target):
                guards.append(dict(scope=scope, key=ident, ast=fingerprint(node)))
            else:
                operations.append(dict(scope=scope, key=ident, before=fingerprint(node),
                                       after=fingerprint(target), text=segment(after, target)))
        previous = None
        for ident, node in right.items():
            if ident not in left:
                if isinstance(node, ast.ClassDef):
                    raise PatchError('A new runtime class must use its independent module')
                operations.append(dict(scope=scope, key=ident, before=None,
                                       after=fingerprint(node), text=segment(after, node), after_key=previous))
            previous = ident

    compare(old, new, [])
    return dict(version=CONTRACT_VERSION,serializer=SERIALIZER,guards=guards,operations=operations)


def locate(tree, scope):
    value = tree
    for ident in scope:
        value = nodes(value).get(ident)
        if not isinstance(value, ast.ClassDef):
            raise PatchError('Installed Python scope is missing')
    return value


def patched(text, plan):
    if plan.get('version') != CONTRACT_VERSION or plan.get('serializer') != SERIALIZER:
        raise PatchError('Unknown source patch format')
    tree = ast.parse(text)
    for guard in plan['guards']:
        node = nodes(locate(tree, guard['scope'])).get(guard['key'])
        if node is None:
            raise PatchError('Required installed declaration is missing')
        if 'header' in guard:
            if not isinstance(node, ast.ClassDef) or class_header(node) != guard['header']:
                raise PatchError('Installed Python class differs from reviewed contract')
        elif fingerprint(node) != guard['ast']:
            raise PatchError('Installed Python dependency differs from reviewed contract')
    result = text
    for operation in plan['operations']:
        tree = ast.parse(result)
        scope = locate(tree, operation['scope'])
        node = nodes(scope).get(operation['key'])
        if node is not None:
            actual = fingerprint(node)
            if actual == operation['after']:
                continue
            if operation['before'] is None or actual != operation['before']:
                raise PatchError('Unknown installed target method; no source was changed')
            lines = result.splitlines(True)
            result = ''.join(lines[:node.lineno - 1]) + operation['text'] + ''.join(lines[node.end_lineno:])
        else:
            if operation['before'] is not None:
                raise PatchError('Installed target method is missing')
            lines = result.splitlines(True)
            previous = nodes(scope).get(operation.get('after_key'))
            if previous is not None:
                offset = previous.end_lineno
            elif isinstance(scope, ast.ClassDef):
                offset = scope.end_lineno
            else:
                offset = 0
                if scope.body and isinstance(scope.body[0], ast.Expr) and isinstance(scope.body[0].value, ast.Constant) and isinstance(scope.body[0].value.value, str):
                    offset = scope.body[0].end_lineno
                for item in scope.body:
                    if isinstance(item, ast.ImportFrom) and item.module == '__future__':
                        offset = max(offset, item.end_lineno)
            result = ''.join(lines[:offset]) + '\n' + operation['text'] + '\n' + ''.join(lines[offset:])
    ast.parse(result, feature_version=(3, 10))
    return result
